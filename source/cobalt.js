const { execFile, spawn } = require("node:child_process");
const net = require("node:net");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const composeFile = join(__dirname, "..", "compose.cobalt.yml");
const leaseName = "scoop-botto-cobalt-9000";
const leasePath = process.platform === "win32"
  ? "\\\\.\\pipe\\" + leaseName
  : join(tmpdir(), leaseName + ".sock");

function compose(...args) {
  return exec("docker", ["compose", "--project-name", "scoop", "--file", composeFile, ...args], {
    env: { ...process.env, COMPOSE_DISABLE_ENV_FILE: "1" },
    timeout: 120_000,
    windowsHide: true,
  });
}

function connectLease() {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(leasePath);
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.removeListener("error", reject);
      socket.on("error", () => socket.destroy());
      socket.unref();
      resolve(socket);
    });
  });
}

async function joinSupervisor() {
  try {
    return await connectLease();
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ECONNREFUSED") throw error;
  }

  // The listening pipe selects one supervisor even if both bots start at once.
  const env = { ...process.env };
  for (const key of ["TOKEN", "GROQ_API_KEY", "GITHUB_TOKEN", "COBALT_API_KEY"]) delete env[key];
  const supervisor = spawn(process.execPath, [__filename], {
    detached: true,
    env,
    stdio: "ignore",
    windowsHide: true,
  });
  supervisor.on("error", () => {});
  supervisor.unref();

  for (let attempt = 0; attempt < 50; attempt++) {
    await delay(100, undefined, { ref: false });
    try {
      return await connectLease();
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ECONNREFUSED") throw error;
    }
  }
  throw new Error("could not connect to the local cobalt supervisor");
}

function startLocalCobalt() {
  const url = URL.parse(process.env.COBALT_API_URL || "");
  if (url?.protocol !== "http:" || url.port !== "9000" ||
      !["127.0.0.1", "localhost"].includes(url.hostname)) return;

  let lastWarning;
  function warn(message) {
    if (message !== lastWarning) console.warn(message);
    lastWarning = message;
  }

  async function keepLease() {
    while (true) {
      try {
        const socket = await joinSupervisor();
        await new Promise((resolve) => {
          socket.once("close", resolve);
          socket.once("data", (result) => {
            if (result.toString() === "ready") lastWarning = undefined;
            else warn("local cobalt could not start. check docker compose");
          });
          if (socket.closed) resolve();
        });
      } catch (error) {
        warn("local cobalt unavailable " + (error.code || error.message));
      }

      // The bot can exit naturally while waiting to reconnect.
      await delay(3000, undefined, { ref: false });
    }
  }

  void keepLease();
}

function supervise() {
  const clients = new Set();
  let running = false;
  let reconciling = false;
  let idleTimer;

  // A child's pipe closes when it exits, including when it cannot run cleanup.
  const server = net.createServer((socket) => {
    clearTimeout(idleTimer);
    clients.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      if (clients.delete(socket)) void reconcile();
    });
    if (running && !reconciling) socket.write("ready");
    void reconcile();
  });

  function closeWhenIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => server.close(), 5000);
  }

  async function reconcile() {
    if (reconciling) return;
    reconciling = true;
    try {
      while (Boolean(clients.size) !== running) {
        if (clients.size) {
          try {
            await compose("up", "--detach", "cobalt");
          } catch {
            for (const socket of clients) socket.end("failed");
            clients.clear();
            break;
          }
          running = true;
          for (const socket of clients) socket.write("ready");
        } else {
          await compose("stop", "cobalt").catch(() => compose("stop", "cobalt")).catch(() => {});
          running = false;
        }
      }
    } finally {
      reconciling = false;
      if (!clients.size) closeWhenIdle();
    }
  }

  server.on("error", (error) => {
    if (error.code !== "EADDRINUSE") process.exitCode = 1;
  });
  server.listen(leasePath, closeWhenIdle);
}

if (require.main === module) supervise();

module.exports = { startLocalCobalt };
