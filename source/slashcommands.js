const {
  ApplicationCommandType,
  ApplicationIntegrationType,
  ContextMenuCommandBuilder,
  Events,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
} = require("discord.js");
const { joinVoiceChannel, getVoiceConnection } = require("@discordjs/voice");
const { GITHUB_REPO, GITHUB_BRANCH } = require("./config");
const { loadHistory, pushHistoryToGitHub } = require("./historylogic");
const { handleRepost, handleDownloadMedia } = require("./repost");
const { handleWho, handleWhoView, isWhitelistWhoView, WHO_VIEW_PREFIX } = require("./who");
const { handleWhitelistInteraction, isWhitelistInteraction, whitelistCommands } = require("./whitelistcommands");
const { handleChatInteraction, handleSummaryInteraction } = require("./chatbot");
const { robloxCommand, groupCommand, handleRobloxLookup, handleRobloxView, isRobloxView } = require("./roblox");
const {
  ACCESS_DENIED,
  HISTORY_SYNC_USER_IDS,
  canUseBot,
  isWhitelistedGuild,
  listWhitelistedGuilds,
  watchGuildWhitelist,
} = require("./whitelists");
const { profile, commandForProfile } = require("./profiles");
const robloxCommands = [robloxCommand, groupCommand];

async function getRandomBestowImage() {
  const response = await fetch(
    `https://api.github.com/repos/${GITHUB_REPO}/contents?ref=${GITHUB_BRANCH}`,
  );

  if (!response.ok) {
    throw new Error("failed to fetch from github");
  }

  const files = await response.json();
  const images = files.filter((f) =>
    /\.(jpg|jpeg|png|gif|webp)$/i.test(f.name),
  );

  if (images.length === 0) return null;

  const randomImage = images[Math.floor(Math.random() * images.length)];
  return `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/${randomImage.name}`;
}

const repostCommand = new SlashCommandBuilder()
  .setName(commandForProfile("repost"))
  .setDescription("download and repost a video with cobalt")
  .addStringOption((option) =>
    option.setName("url").setDescription("link to the video").setRequired(true),
  )
  .addBooleanOption((option) =>
    option.setName("private").setDescription("only show the reply to you"),
  );

const summarizeCommand = new ContextMenuCommandBuilder()
  .setName("can't read? summarize this, chud")
  .setType(ApplicationCommandType.Message);

const downloadMediaCommand = new ContextMenuCommandBuilder()
  .setName("download media")
  .setType(ApplicationCommandType.Message);

const whoCommand = new SlashCommandBuilder()
  .setName("who")
  .setDescription("show a discord profile")
  .addUserOption((option) =>
    option.setName("user").setDescription("person to look up"),
  )
  .addStringOption((option) =>
    option.setName("id").setDescription("discord user id to look up"),
  )
  .addBooleanOption((option) =>
    option.setName("private").setDescription("only show the reply to you"),
  );
const whoMenuCommand = new ContextMenuCommandBuilder()
  .setName(whoCommand.name)
  .setType(ApplicationCommandType.User);

const chatCommand = new SlashCommandBuilder()
  .setName(profile.name)
  .setDescription(`talk to ${profile.name}`)
  .addStringOption((option) =>
    option.setName("message").setDescription("what you want to say").setRequired(true),
  );

const commands = [
  chatCommand,
  new SlashCommandBuilder()
    .setName(commandForProfile("bestow"))
    .setDescription("get a random bestow image"),
  new SlashCommandBuilder()
    .setName(commandForProfile("status"))
    .setDescription("check if the bot is online"),
  new SlashCommandBuilder()
    .setName(commandForProfile("join"))
    .setDescription("join your current voice channel"),
  new SlashCommandBuilder()
    .setName(commandForProfile("leave"))
    .setDescription("leave the voice channel"),
  new SlashCommandBuilder()
    .setName(commandForProfile("synctogithub"))
    .setDescription("sync conversation history to github"),
  repostCommand,
  summarizeCommand,
  downloadMediaCommand,
  whoCommand,
  whoMenuCommand,
  ...robloxCommands,
].map((cmd) => cmd.toJSON());

const personalCommands = [
  chatCommand,
  repostCommand,
  summarizeCommand,
  downloadMediaCommand,
  whoCommand,
  whoMenuCommand,
  ...robloxCommands,
].map((cmd) => ({
  ...cmd.toJSON(),
  integration_types: [ApplicationIntegrationType.UserInstall],
  contexts: [InteractionContextType.BotDM, InteractionContextType.PrivateChannel],
})).concat(whitelistCommands.map((command) => ({
  ...command.toJSON(),
  integration_types: [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall],
  contexts: [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel],
})));

async function handleInteraction(interaction) {
  if (isWhitelistInteraction(interaction)) return handleWhitelistInteraction(interaction);
  const { commandName, user } = interaction;
  const isWhoView = interaction.isStringSelectMenu() && interaction.customId.startsWith(WHO_VIEW_PREFIX);
  const isRobloxCard = isRobloxView(interaction);
  if (isWhoView && isWhitelistWhoView(interaction)) return handleWhoView(interaction);
  const isSummary = commandName === summarizeCommand.name && interaction.isMessageContextMenuCommand();
  const isDownloadMedia = commandName === downloadMediaCommand.name && interaction.isMessageContextMenuCommand();
  const isChatInput = interaction.isChatInputCommand();
  const isWho = commandName === whoCommand.name &&
    (isChatInput || interaction.isUserContextMenuCommand());
  if (!isWhoView && !isRobloxCard && !isSummary && !isDownloadMedia && !isWho && !isChatInput) return;
  const isRepost = commandName === repostCommand.name;
  const inGuild = interaction.inGuild();
  if (!canUseBot(user.id)) {
    return interaction.reply({ content: ACCESS_DENIED });
  }
  if (inGuild && !isWhitelistedGuild(interaction.guildId)) {
    return interaction.reply({ content: "this server isnt whitelisted", flags: MessageFlags.Ephemeral });
  }
  if (isWhoView) return handleWhoView(interaction);
  if (isWho) return handleWho(interaction);
  if (isRobloxCard) return handleRobloxView(interaction);
  if (isChatInput && robloxCommands.some((command) => command.name === commandName)) {
    return handleRobloxLookup(interaction);
  }

  if (isSummary || isDownloadMedia) {
    const target = interaction.targetMessage;
    const botId = interaction.client.user.id;
    if (target?.author?.id === botId || target?.applicationId === botId) {
      return interaction.reply({ content: "do that again and i'll actually end you", flags: MessageFlags.Ephemeral });
    }
    return isSummary ? handleSummaryInteraction(interaction) : handleDownloadMedia(interaction);
  }

  if (isRepost) {
    return handleRepost(interaction, { publicReply: !inGuild });
  }

  if (commandName === chatCommand.name) return handleChatInteraction(interaction);
  if (!inGuild) return;

  if (commandName === commandForProfile("status")) {
    const ping = interaction.client.ws.ping;
    const onlineSince = interaction.client.readyTimestamp;
    const status = ["online"];
    if (ping >= 0) status.push(`gateway ping ${Math.round(ping)} ms`);
    if (onlineSince) status.push(`ready <t:${Math.floor(onlineSince / 1000)}:R>`);
    return interaction.reply(status.join(" · "));
  }

  if (interaction.commandName === commandForProfile("bestow")) {
    await interaction.deferReply();

    try {
      const imageUrl = await getRandomBestowImage();

      if (!imageUrl) {
        return await interaction.editReply("repo empty");
      }

      return await interaction.editReply(imageUrl);
    } catch (error) {
      console.error("Bestow error:", error.message);
      return await interaction.editReply("fail to get image :(");
    }
  }

  if (interaction.commandName === commandForProfile("join")) {
    const voiceChannel = interaction.member.voice.channel;

    if (!voiceChannel) {
      return interaction.reply({
        content: "u gotta be in da channel",
        ephemeral: true,
      });
    }

    const permissions = voiceChannel.permissionsFor(interaction.client.user);
    if (
      !permissions.has(PermissionFlagsBits.Connect) ||
      !permissions.has(PermissionFlagsBits.Speak)
    ) {
      return interaction.reply({
        content: "i need perms to join",
        ephemeral: true,
      });
    }

    try {
      joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: interaction.guild.id,
        adapterCreator: interaction.guild.voiceAdapterCreator,
      });

      return await interaction.reply("yo im here");
    } catch (error) {
      console.error(error);
      return await interaction.reply({
        content: "Cant fkn join spermsped",
        ephemeral: true,
      });
    }
  }

  if (interaction.commandName === commandForProfile("leave")) {
    const connection = getVoiceConnection(interaction.guild.id);

    if (!connection) {
      return interaction.reply({
        content: "not in a fkn vc spermsped",
        ephemeral: true,
      });
    }

    connection.destroy();
    return await interaction.reply("yo im out");
  }

  if (interaction.commandName === commandForProfile("synctogithub")) {
    if (!HISTORY_SYNC_USER_IDS.has(interaction.user.id)) {
      return interaction.reply({ content: ACCESS_DENIED });
    }
    await interaction.deferReply();
    try {
      const history = loadHistory();
      const synced = await pushHistoryToGitHub(history);
      return await interaction.editReply(synced ? "history synced to github" : "sync failed");
    } catch (error) {
      console.error("sync error:", error.message);
      return await interaction.editReply("sync failed");
    }
  }
}

async function registerCommands(client) {
  const rest = new REST({ version: "10" }).setToken(process.env.TOKEN);
  const registeredGuilds = new Set();

  async function syncGuildCommands() {
    const guilds = new Set(listWhitelistedGuilds());
    for (const id of registeredGuilds) {
      if (!guilds.has(id)) registeredGuilds.delete(id);
    }
    for (const guildId of guilds) {
      if (registeredGuilds.has(guildId)) continue;
      try {
        await rest.put(
          Routes.applicationGuildCommands(process.env.CLIENT_ID, guildId),
          { body: commands },
        );
        registeredGuilds.add(guildId);
        console.log(`slash commands registered for whitelisted guild: ${guildId}`);
      } catch (error) {
        console.error(`Could not register commands for guild ${guildId}:`, error.code || error.name);
      }
    }
  }

  let pending = Promise.resolve();
  const reportGuildError = (error) =>
    console.error("Could not update whitelisted guild commands:", error.code || error.name);
  function queueGuildSync() {
    pending = pending.then(syncGuildCommands).catch(reportGuildError);
    return pending;
  }
  try {
    watchGuildWhitelist(queueGuildSync).on("error", reportGuildError);
  } catch (error) {
    reportGuildError(error);
  }
  client.on(Events.GuildCreate, (guild) => {
    if (isWhitelistedGuild(guild.id)) queueGuildSync();
  });
  client.on(Events.GuildDelete, (guild) => registeredGuilds.delete(guild.id));
  await queueGuildSync();

  const globalRoute = Routes.applicationCommands(process.env.CLIENT_ID);
  let repostRegistered = false;
  for (const command of personalCommands) {
    try {
      await rest.post(globalRoute, { body: command });
      if (command.name === repostCommand.name) repostRegistered = true;
      console.log(`personal slash command registered: /${command.name}`);
    } catch (error) {
      console.error(`Could not register /${command.name} for User Install:`, error.code || error.name);
    }
  }

  if (profile.name !== "scoop" || !repostRegistered) return;

  try {
    const registered = await rest.get(globalRoute);
    const legacy = registered.find((command) =>
      command.name === "repost" &&
      command.type === ApplicationCommandType.ChatInput &&
      command.description === repostCommand.description &&
      command.integration_types?.includes(ApplicationIntegrationType.UserInstall) &&
      command.contexts?.includes(InteractionContextType.PrivateChannel) &&
      !command.contexts.includes(InteractionContextType.Guild),
    );
    if (legacy) await rest.delete(Routes.applicationCommand(process.env.CLIENT_ID, legacy.id));
  } catch (error) {
    console.error("Could not remove the retired personal /repost command:", error.code || error.name);
  }
}

module.exports = {
  commands,
  handleInteraction,
  registerCommands,
  getRandomBestowImage,
};
