const { loadHistory, pushHistoryToGitHub } = require("./historylogic");

async function sync() {
  const synced = await pushHistoryToGitHub(loadHistory());
  if (synced) {
    console.log("history synced to github");
  } else {
    console.error("history sync failed or the selected profile has no history to sync");
    process.exitCode = 1;
  }
}

sync();
