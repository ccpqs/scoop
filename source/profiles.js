require("dotenv").config({ quiet: true });

const BOTTO_HISTORY_REPO = "ccpqs/botto-conversations";
const profiles = {
  scoop: {
    name: "scoop",
    displayName: "Scoop",
    commandSuffix: "qa",
    historyFile: "history.scoop.json",
    historyRepo: process.env.SCOOP_HISTORY_REPO?.trim() || null,
  },
  botto: {
    name: "botto",
    displayName: "Botto",
    commandSuffix: "",
    historyFile: "history.botto.json",
    historyRepo: BOTTO_HISTORY_REPO,
  },
};

const selected = process.env.BOT_PROFILE?.trim().toLowerCase() || "scoop";
if (!Object.hasOwn(profiles, selected)) {
  throw new Error("BOT_PROFILE must be scoop or botto");
}
const profile = profiles[selected];
if (selected === "scoop" && profile.historyRepo?.toLowerCase() === BOTTO_HISTORY_REPO) {
  throw new Error("SCOOP_HISTORY_REPO must be separate from Botto's history repository");
}

function commandForProfile(baseName) {
  return baseName + profile.commandSuffix;
}

module.exports = { profile, commandForProfile };
