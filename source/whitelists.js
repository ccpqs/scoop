const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const { profile } = require("./profiles");

const OWNER_ID = "950461771683074119";
const MAX_DISCORD_ID = (1n << 64n) - 1n;
const WHITELIST_DIR = path.join(__dirname, "..", "..", ".botto-whitelists");

const guilds = {
  scoop: [
    "1357564629773189253",
    "1111006640397881345",
  ],
  botto: [
    "1059107251366932480",
    "1111006640397881345",
    "1357564629773189253",
  ],
};

const HISTORY_SYNC_USER_IDS = new Set([OWNER_ID]);
const ACCESS_DENIED = "i don't answer to PEONS alright? okay?";

function isOwner(userId) {
  return userId === OWNER_ID;
}

function isDiscordId(id) {
  return typeof id === "string" && /^[1-9]\d{0,19}$/.test(id) && BigInt(id) <= MAX_DISCORD_ID;
}

function whitelistDirectory(profileName, type) {
  if (!Object.hasOwn(guilds, profileName)) throw new Error("unknown whitelist profile");
  return path.join(WHITELIST_DIR, profileName, type);
}

function isWhitelistedUser(userId, profileName = profile.name) {
  if (!isDiscordId(userId) || isOwner(userId)) return false;
  try {
    const file = path.join(whitelistDirectory(profileName, "users"), userId);
    return Boolean(fs.statSync(file, { throwIfNoEntry: false })?.isFile());
  } catch (error) {
    console.error("Could not read the user whitelist:", error.code || error.name);
    return false;
  }
}

function canUseBot(userId) {
  return isOwner(userId) || isWhitelistedUser(userId);
}

function listEntries(profileName, type) {
  try {
    return fs.readdirSync(whitelistDirectory(profileName, type), { withFileTypes: true })
      .filter((entry) => entry.isFile() && isDiscordId(entry.name))
      .map((entry) => entry.name);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function listWhitelistedUsers(profileName) {
  return listEntries(profileName, "users").filter((id) => !isOwner(id));
}

function setUserWhitelist(profileName, userId, allowed) {
  if (!isDiscordId(userId) || isOwner(userId)) throw new Error("invalid user whitelist entry");
  const directory = whitelistDirectory(profileName, "users");
  const file = path.join(directory, userId);
  try {
    if (allowed) {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(file, "", { flag: "wx" });
    } else {
      fs.unlinkSync(file);
    }
    return true;
  } catch (error) {
    if (error.code === (allowed ? "EEXIST" : "ENOENT")) return false;
    throw error;
  }
}

function isWhitelistedGuild(guildId, profileName = profile.name) {
  if (!isDiscordId(guildId)) return false;
  const file = path.join(whitelistDirectory(profileName, "guilds"), guildId);
  try {
    return fs.readFileSync(file, "utf8") === "allow";
  } catch (error) {
    if (error.code === "ENOENT") return guilds[profileName].includes(guildId);
    throw error;
  }
}

function listWhitelistedGuilds(profileName = profile.name) {
  const ids = new Set([...listEntries(profileName, "guilds"), ...guilds[profileName]]);
  return [...ids].filter((id) => isWhitelistedGuild(id, profileName));
}

function setGuildWhitelist(profileName, guildId, allowed) {
  if (!isDiscordId(guildId)) throw new Error("invalid guild whitelist entry");
  if (isWhitelistedGuild(guildId, profileName) === allowed) return false;

  const directory = whitelistDirectory(profileName, "guilds");
  const file = path.join(directory, guildId);
  const temporaryFile = path.join(directory, `${randomUUID()}.tmp`);
  fs.mkdirSync(directory, { recursive: true });
  try {
    fs.writeFileSync(temporaryFile, allowed ? "allow" : "deny", { flag: "wx" });
    fs.renameSync(temporaryFile, file);
  } finally {
    fs.rmSync(temporaryFile, { force: true });
  }
  return true;
}

function watchGuildWhitelist(onChange) {
  const directory = whitelistDirectory(profile.name, "guilds");
  fs.mkdirSync(directory, { recursive: true });
  return fs.watch(directory, { persistent: false }, (_, filename) => {
    if (!filename || isDiscordId(filename)) onChange();
  });
}

module.exports = {
  ACCESS_DENIED,
  HISTORY_SYNC_USER_IDS,
  canUseBot,
  isDiscordId,
  isOwner,
  isWhitelistedGuild,
  isWhitelistedUser,
  listWhitelistedGuilds,
  listWhitelistedUsers,
  setGuildWhitelist,
  setUserWhitelist,
  watchGuildWhitelist,
};
