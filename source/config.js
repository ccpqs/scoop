const path = require('path');
const { profile } = require('./profiles');

const GITHUB_REPO = 'ccpqs/botto-images';
const GITHUB_BRANCH = 'main';
const HISTORY_REPO = profile.historyRepo;
const HISTORY_FILE = path.join(__dirname, '..', profile.historyFile);
const CONVERSATION_TIMEOUT = 5 * 60 * 1000;
const HISTORY_RETENTION_DAYS = 3;

// conversation state tracking per user
const conversationState = new Map();

const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - CONVERSATION_TIMEOUT;
    for (const [key, state] of conversationState) {
        if (!state.pending && state.lastMessage <= cutoff) conversationState.delete(key);
    }
}, CONVERSATION_TIMEOUT);
cleanupTimer.unref();

module.exports = {
    GITHUB_REPO,
    GITHUB_BRANCH,
    HISTORY_REPO,
    HISTORY_FILE,
    CONVERSATION_TIMEOUT,
    HISTORY_RETENTION_DAYS,
    conversationState
};
