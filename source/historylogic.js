const fs = require('fs');
const {
    HISTORY_FILE,
    HISTORY_REPO,
    HISTORY_RETENTION_DAYS
} = require('./config');
const { HISTORY_SYNC_USER_IDS } = require('./whitelists');

// load history from file
function loadHistory() {
    try {
        if (fs.existsSync(HISTORY_FILE)) {
            return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
        }
    } catch (e) {
        console.error('Error loading history:', e.message);
    }
    return [];
}

// save history to file and push to da hub
function saveHistory(history, { syncToGitHub = false } = {}) {
    try {
        fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2), 'utf8');
        // push to github asynchronously
        if (syncToGitHub && HISTORY_REPO && process.env.GITHUB_TOKEN) {
            pushHistoryToGitHub(history).catch(err => console.error('github sync failed:', err.message));
        }
    } catch (e) {
        console.error('error saving history:', e.message);
    }
}

// push history to github repo
async function pushHistoryToGitHub(history) {
    if (!HISTORY_REPO || !process.env.GITHUB_TOKEN || !history.length) return false;

    try {
        const content = Buffer.from(JSON.stringify(history, null, 2)).toString('base64');
        const url = `https://api.github.com/repos/${HISTORY_REPO}/contents/history.json`;

        // get current file sha
        const getRes = await fetch(url, {
            headers: { 'Authorization': `token ${process.env.GITHUB_TOKEN}` }
        });

        let sha = null;
        if (getRes.ok) {
            const data = await getRes.json();
            sha = data.sha;
        }

        // push update
        const putRes = await fetch(url, {
            method: 'PUT',
            headers: {
                'Authorization': `token ${process.env.GITHUB_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                message: 'Update conversation history',
                content: content,
                sha: sha
            })
        });

        if (!putRes.ok) console.error('github push failed:', putRes.status);
        return putRes.ok;
    } catch (e) {
        console.error('github push error:', e.code || e.name);
        return false;
    }
}

// clean up old history entries (older than 3 days)
function cleanOldHistory(history) {
    const threeDaysAgo = Date.now() - (HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    return history.filter(entry => entry.timestamp > threeDaysAgo);
}

// add message to history
function addToHistory(userId, userMessage, botResponse, username, guildId, channelId) {
    let history = loadHistory();
    history.push({
        timestamp: Date.now(),
        userId,
        username,
        guildId,
        channelId,
        userMessage,
        botResponse
    });
    history = cleanOldHistory(history);
    saveHistory(history, { syncToGitHub: HISTORY_SYNC_USER_IDS.has(userId) });
}

module.exports = {
    loadHistory,
    saveHistory,
    pushHistoryToGitHub,
    cleanOldHistory,
    addToHistory
};
