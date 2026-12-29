const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  SnowflakeUtil,
  StringSelectMenuBuilder,
  escapeMarkdown,
  time,
} = require("discord.js");
const { profile } = require("./profiles");
const { buildProfileCard, whitelistBackButton, WHITELISTS_PREFIX } = require("./cards");
const { openWhoCard } = require("./who");
const {
  ACCESS_DENIED,
  isDiscordId,
  isOwner,
  isWhitelistedGuild,
  isWhitelistedUser,
  listWhitelistedGuilds,
  listWhitelistedUsers,
  setGuildWhitelist,
  setUserWhitelist,
} = require("./whitelists");

const TABS = ["users", "guilds"];
const PROFILES = ["scoop", "botto"];
const PAGE_SIZE = 15;

const whitelistCommands = [
  ...["whitelist", "unwhitelist"].map((name) => new SlashCommandBuilder()
    .setName(name)
    .setDescription(name === "whitelist" ? "allow a user or server" : "remove a user or server from the whitelist")
    .addUserOption((option) => option.setName("user").setDescription("user to update"))
    .addStringOption((option) => option.setName("id").setDescription("user id when you can't select the user"))
    .addStringOption((option) => option.setName("guild").setDescription("server id to update"))
    .addBooleanOption((option) => option.setName("qa").setDescription("true for scoop, false for botto"))
    .addBooleanOption((option) => option.setName("private").setDescription("only show the reply to you"))),
  new SlashCommandBuilder()
    .setName("whitelists")
    .setDescription("view the scoop and botto whitelists")
    .addBooleanOption((option) => option.setName("private").setDescription("only show the reply to you")),
];
const commandNames = new Set(whitelistCommands.map((command) => command.name));

function isWhitelistInteraction(interaction) {
  return (interaction.isChatInputCommand() && commandNames.has(interaction.commandName)) ||
    ((interaction.isButton() || interaction.isStringSelectMenu()) &&
      interaction.customId.startsWith(WHITELISTS_PREFIX));
}

function privateReply(content) {
  return { content, flags: MessageFlags.Ephemeral };
}

function displayName(name, length) {
  return name?.replace(/\s+/g, " ").trim().slice(0, length);
}

function getAllowedProfiles(tab, id) {
  const isAllowed = tab === "guilds" ? isWhitelistedGuild : isWhitelistedUser;
  return PROFILES.filter((name) => isAllowed(id, name));
}

function navButton(label, customId, active = false) {
  return new ButtonBuilder()
    .setLabel(label)
    .setCustomId(WHITELISTS_PREFIX + customId)
    .setStyle(active ? ButtonStyle.Primary : ButtonStyle.Secondary);
}

function buildWhitelistCard(client, tab, requestedPage = 0) {
  const list = tab === "guilds" ? listWhitelistedGuilds : listWhitelistedUsers;
  const entries = new Map();
  for (const name of PROFILES) {
    for (const id of list(name)) {
      if (!entries.has(id)) entries.set(id, []);
      entries.get(id).push(name);
    }
  }

  const pageCount = Math.max(1, Math.ceil(entries.size / PAGE_SIZE));
  const page = Math.min(Math.max(0, Number(requestedPage) || 0), pageCount - 1);
  const ids = [...entries.keys()].sort().slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const tabs = new ActionRowBuilder().addComponents(...TABS.map((name) =>
    navButton(name, `${name}:0`, name === tab).setDisabled(name === tab),
  ));
  const actionRows = [tabs];
  const isGuild = tab === "guilds";
  const lines = ids.map((id) => {
    const guildName = displayName(client.guilds.cache.get(id)?.name, 36);
    const name = isGuild ? escapeMarkdown(guildName || "server") : `<@${id}>`;
    return `${name} · \`${id}\` · ${entries.get(id).join(", ")}`;
  });

  if (ids.length) {
    const picker = new StringSelectMenuBuilder()
      .setCustomId(`${WHITELISTS_PREFIX}pick:${tab}:${page}`)
      .setPlaceholder(isGuild ? "open a server" : "open a profile")
      .addOptions(ids.map((id) => {
        const name = isGuild ? client.guilds.cache.get(id)?.name : client.users.cache.get(id)?.username;
        return { label: displayName(name, 100) || id, value: id, description: entries.get(id).join(", ") };
      }));
    actionRows.push(new ActionRowBuilder().addComponents(picker));
  }
  if (pageCount > 1) {
    actionRows.push(new ActionRowBuilder().addComponents(
      navButton("<", `${tab}:${page - 1}`).setDisabled(page === 0),
      navButton(">", `${tab}:${page + 1}`).setDisabled(page === pageCount - 1),
    ));
  }

  return buildProfileCard({
    header: `-# scoop and botto\n## whitelists\n${entries.size} ${tab} · page ${page + 1} of ${pageCount}`,
    avatar: client.user.displayAvatarURL({ size: 256 }),
    avatarDescription: `${profile.name} avatar`,
    sections: [lines.join("\n") || `no whitelisted ${tab}`],
    actionRows,
  });
}

function describeGuild(guild) {
  const channels = guild.channels.cache;
  const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia];
  const text = channels.filter((channel) => textTypes.includes(channel.type));
  const voice = channels.filter((channel) => [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type));
  const categories = channels.filter((channel) => channel.type === ChannelType.GuildCategory);
  const members = guild.memberCount;
  const bots = guild.members.cache.filter((member) => member.user.bot).size;
  const completeMemberCount = Number.isInteger(members) && guild.members.cache.size === members;
  const overview = [
    `**owner** · <@${guild.ownerId}>`,
    `**members** · ${members ?? "unavailable"}`,
    `**bots** · ${bots}${completeMemberCount ? "" : " cached"}`,
    `**channels** · ${channels.size} total · ${text.size} text · ${voice.size} voice and stage`,
  ];

  const publicChannels = [...text.values(), ...voice.values()]
    .filter((channel) => channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel));
  const publicChannelList = publicChannels.slice(0, 8).map((channel) => `<#${channel.id}>`).join(" ");
  const adminRoles = guild.roles.cache.filter((role) => role.permissions.has(PermissionFlagsBits.Administrator));
  const adminList = [...adminRoles.values()].slice(0, 8).map((role) =>
    role.id === guild.id ? "everyone" : `<@&${role.id}>`,
  ).join(" ");
  const more = (count) => count > 8 ? ` · +${count - 8} more` : "";
  return {
    overview,
    detail: [
      ...overview,
      `**categories** · ${categories.size}`,
      `**stage channels** · ${voice.filter((channel) => channel.type === ChannelType.GuildStageVoice).size}`,
      `**public channels** · ${publicChannelList || "none"}${more(publicChannels.length)}`,
      `**admin roles** · ${adminList || "none"}${more(adminRoles.size)}`,
    ],
  };
}

function buildGuildCard(client, id, page, view, profiles) {
  const cached = client.guilds.cache.get(id);
  const guild = cached?.available ? cached : null;
  const timestamp = Math.floor(SnowflakeUtil.timestampFrom(id) / 1000);
  const access = `**whitelisted for** · ${profiles.join(", ")}`;
  const unavailable = ["server details are unavailable to this bot"];
  const views = guild ? describeGuild(guild) : { overview: unavailable, detail: unavailable };
  const selectedView = view === "detail" ? "detail" : "overview";
  const selector = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId(`${WHITELISTS_PREFIX}guild:${id}:${page}`)
    .addOptions(Object.keys(views).map((name) => ({
      label: name, value: name, default: name === selectedView,
    }))));
  const actions = new ActionRowBuilder().addComponents(whitelistBackButton("guilds", page));
  if (guild?.icon) {
    actions.addComponents(new ButtonBuilder().setLabel("server icon").setStyle(ButtonStyle.Link)
      .setURL(guild.iconURL({ size: 1024 })));
  }
  const name = escapeMarkdown(displayName(guild?.name, 100) || "discord server");
  return buildProfileCard({
    header: `-# server identified\n## ${name}\n\`${id}\`\ncreated ${time(timestamp, selectedView === "detail" ? "F" : "D")}`,
    avatar: guild?.iconURL({ size: 256 }) || client.user.displayAvatarURL({ size: 256 }),
    avatarDescription: guild?.icon ? "server icon" : `${profile.name} avatar`,
    sections: [[...views[selectedView], access].join("\n")],
    actionRows: [selector, actions],
  });
}

function updateWhitelist(interaction, flags) {
  const { options, commandName } = interaction;
  const user = options.getUser("user");
  const userId = options.getString("id")?.trim();
  const guildId = options.getString("guild")?.trim();
  if (guildId !== undefined && (user || userId !== undefined)) {
    return interaction.reply(privateReply("pick a user or enter a server id"));
  }
  const isGuild = guildId !== undefined;
  const id = isGuild ? guildId : user?.id ?? userId;
  if (!isDiscordId(id)) {
    return interaction.reply(privateReply("pick a user or enter a valid user or server id"));
  }
  if (!isGuild && isOwner(id)) {
    return interaction.reply(privateReply("the owner already has separate access"));
  }

  const qa = options.getBoolean("qa");
  const target = qa === null ? profile.name : qa ? "scoop" : "botto";
  const allow = commandName === "whitelist";
  const set = isGuild ? setGuildWhitelist : setUserWhitelist;
  const changed = set(target, id, allow);
  const subject = isGuild ? `server \`${id}\`` : `<@${id}>`;
  const status = allow
    ? changed ? "is now whitelisted for" : "is already whitelisted for"
    : changed ? "was removed from the whitelist for" : "is already off the whitelist for";
  return interaction.reply({
    content: `${subject} ${status} ${target}`,
    flags,
    allowedMentions: { parse: [] },
  });
}

async function handleWhitelistInteraction(interaction) {
  if (!isOwner(interaction.user.id)) return interaction.reply({ content: ACCESS_DENIED });
  try {
    if (interaction.isChatInputCommand()) {
      const flags = interaction.options.getBoolean("private") === true ? MessageFlags.Ephemeral : 0;
      if (interaction.commandName !== "whitelists") return updateWhitelist(interaction, flags);
      const card = buildWhitelistCard(interaction.client, "users");
      return interaction.reply({ ...card, flags: card.flags | flags });
    }

    const [action, target, page] = interaction.customId.slice(WHITELISTS_PREFIX.length).split(":");
    if (interaction.isButton() && TABS.includes(action)) {
      return interaction.update(buildWhitelistCard(interaction.client, action, target));
    }
    if (interaction.isStringSelectMenu() && action === "pick" && TABS.includes(target)) {
      const [id] = interaction.values;
      const profiles = getAllowedProfiles(target, id);
      if (!profiles.length) return interaction.reply(privateReply("that entry is no longer whitelisted"));
      if (target === "users") return await openWhoCard(interaction, id, "overview", page);
      return interaction.update(buildGuildCard(interaction.client, id, page, "overview", profiles));
    }
    if (interaction.isStringSelectMenu() && action === "guild") {
      const profiles = getAllowedProfiles("guilds", target);
      if (!profiles.length) return interaction.reply(privateReply("that server is no longer whitelisted"));
      return interaction.update(buildGuildCard(interaction.client, target, page, interaction.values[0], profiles));
    }
  } catch (error) {
    console.error("Could not handle whitelist interaction:", error.code || error.name);
    const reply = privateReply("couldnt open or update the whitelist right now");
    if (interaction.deferred || interaction.replied) return interaction.followUp(reply);
    return interaction.reply(reply);
  }
}

module.exports = { handleWhitelistInteraction, isWhitelistInteraction, whitelistCommands };
