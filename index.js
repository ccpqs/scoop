const { Client, GatewayIntentBits, Events, Partials } = require('discord.js');
const { handleInteraction, registerCommands } = require('./source/slashcommands');
const { handleMessage } = require('./source/chatbot');
const { startLocalCobalt } = require('./source/cobalt');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

client.once(Events.ClientReady, () => {
  console.log(`logged in as ${client.user.tag}`);
});

client.on(Events.InteractionCreate, handleInteraction);

client.on(Events.MessageCreate, handleMessage);

startLocalCobalt();
client.login(process.env.TOKEN);

// register slash commands
(async () => {
  await registerCommands(client);
})();
