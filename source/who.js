const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  RESTJSONErrorCodes,
  StringSelectMenuBuilder,
  escapeMarkdown,
  time,
} = require("discord.js");
const { ACCESS_DENIED, isDiscordId, isOwner, isWhitelistedUser } = require("./whitelists");
const { buildProfileCard, formatAccountAge, whitelistBackButton } = require("./cards");

const WHO_VIEW_PREFIX = "who:view:";

function buildWhoCard({ user, member, guild, requesterId, view = "overview", backPage }) {
  const displayName = member?.displayName ?? member?.nick ?? user.displayName ?? user.username;
  const name = escapeMarkdown(displayName.replace(/\s+/g, " ").trim());
  const username = escapeMarkdown(user.username);
  const avatar = member?.displayAvatarURL?.({ size: 256 }) ?? user.displayAvatarURL({ size: 256 });
  const joined = member?.joinedTimestamp ?? Date.parse(member?.joined_at);
  const topRole = member?.roles?.highest;
  const createdAt = Math.floor(user.createdTimestamp / 1000);

  const accountAge = `◷ **account age** · ${formatAccountAge(user.createdTimestamp)}`;
  const server = [];
  if (Number.isFinite(joined)) server.push(`◇ **server joined** · ${time(Math.floor(joined / 1000), "D")}`);
  if (topRole && topRole.id !== guild?.id) {
    server.push(`◆ **top role** · <@&${topRole.id}>`);
  }
  const botDetails = [
    "-# bot access",
    `**scoop access** · ${formatAccess(user.id, "scoop")}`,
    `**botto access** · ${formatAccess(user.id, "botto")}`,
  ];
  const views = {
    overview: [accountAge, ...server],
    detail: [
      `**account created** · ${time(createdAt, "F")}`,
      accountAge,
      `**account type** · ${user.bot ? "bot" : "user"}`,
      "",
      ...botDetails,
      "",
      "-# open profile for any public bio, pronouns or connections",
    ],
  };
  if (server.length) {
    views.server = [
      `**server** · ${escapeMarkdown(guild?.name || "this server")}`,
      ...server,
    ];
    if (Number.isFinite(joined)) views.server.push(`**time in server** · ${formatAccountAge(joined)}`);
  }
  const selectedView = Object.hasOwn(views, view) ? view : "overview";

  const customId = `${WHO_VIEW_PREFIX}${user.id}:${requesterId}`;
  const selector = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(backPage === undefined ? customId : `${customId}:${backPage}`)
      .addOptions(Object.keys(views).map((name) => ({
        label: name,
        value: name,
        default: name === selectedView,
      }))),
  );
  const actions = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("profile")
      .setURL(`https://discord.com/users/${user.id}`),
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("avatar")
      .setURL(avatar),
  );
  if (backPage !== undefined) actions.addComponents(whitelistBackButton("users", backPage));
  return buildProfileCard({
    header: [
      "-# user identified",
      `## ${name || username}`,
      `@${username} · \`${user.id}\`${user.bot ? " · bot" : ""}`,
      `created ${time(createdAt, "D")}`,
    ].join("\n"),
    avatar,
    avatarDescription: `avatar for ${user.username}`,
    sections: [views[selectedView].join("\n")],
    actionRows: [selector, actions],
  });
}

function formatAccess(userId, profileName) {
  if (isOwner(userId)) return "owner";
  return isWhitelistedUser(userId, profileName) ? "whitelisted" : "not whitelisted";
}

async function handleWho(interaction) {
  const fromMenu = interaction.isUserContextMenuCommand();
  const isPrivate = !fromMenu && interaction.options.getBoolean("private") === true;
  let user = fromMenu ? interaction.targetUser : interaction.options.getUser("user");
  const id = fromMenu ? null : interaction.options.getString("id")?.trim() ?? null;
  if (id !== null) {
    if (user) {
      return interaction.reply({ content: "pick a user or enter an id", flags: MessageFlags.Ephemeral });
    }
    if (!isDiscordId(id)) {
      return interaction.reply({ content: "enter a valid discord user id", flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply(isPrivate ? { flags: MessageFlags.Ephemeral } : {});
    try {
      user = await interaction.client.users.fetch(id);
    } catch (error) {
      const content = error.code === RESTJSONErrorCodes.UnknownUser
        ? "couldnt find a user with that id"
        : "couldnt look up that id right now";
      return interaction.editReply(content);
    }
  }
  user ??= interaction.user;

  const selectedMember = fromMenu ? interaction.targetMember : interaction.options.getMember("user");
  const member = selectedMember ??
    (user.id === interaction.user.id ? interaction.member : interaction.guild?.members.cache.get(user.id));

  const card = buildWhoCard({
    user,
    member,
    guild: interaction.guild,
    requesterId: interaction.user.id,
  });
  if (id !== null) return interaction.editReply(card);
  if (isPrivate) card.flags |= MessageFlags.Ephemeral;
  return interaction.reply(card);
}

async function handleWhoView(interaction) {
  const [userId, requesterId, backPage] = interaction.customId.slice(WHO_VIEW_PREFIX.length).split(":");
  if (backPage !== undefined && !isOwner(interaction.user.id)) {
    return interaction.reply({ content: ACCESS_DENIED });
  }
  if (requesterId !== interaction.user.id) {
    return interaction.reply({
      content: "open your own who card to use these controls",
      flags: MessageFlags.Ephemeral,
    });
  }

  if (backPage !== undefined && !["scoop", "botto"].some((name) => isWhitelistedUser(userId, name))) {
    return interaction.reply({
      content: "that user is no longer whitelisted",
      flags: MessageFlags.Ephemeral,
    });
  }
  const view = interaction.values[0] === "account" ? "detail" : interaction.values[0];
  return openWhoCard(interaction, userId, view, backPage);
}

async function openWhoCard(interaction, userId, view = "overview", backPage) {
  await interaction.deferUpdate();
  const user = await interaction.client.users.fetch(userId).catch(() => null);
  if (!user) {
    return interaction.followUp({
      content: "couldnt open that profile right now",
      flags: MessageFlags.Ephemeral,
    });
  }

  return interaction.editReply(buildWhoCard({
    user,
    member: interaction.guild?.members.cache.get(userId),
    guild: interaction.guild,
    requesterId: interaction.user.id,
    view,
    backPage,
  }));
}

function isWhitelistWhoView(interaction) {
  return interaction.customId.slice(WHO_VIEW_PREFIX.length).split(":").length === 3;
}

module.exports = { handleWho, handleWhoView, isWhitelistWhoView, openWhoCard, WHO_VIEW_PREFIX };
