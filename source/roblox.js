const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  escapeMarkdown,
  time,
} = require("discord.js");
const { buildProfileCard, formatAccountAge } = require("./cards");
const { getProfile, getGroup } = require("./robloxapi");

const CARD_PREFIX = "roblox:card:";
const CARD_LIFETIME_MS = 30 * 60 * 1000;
const cards = new Map();
const numbers = new Intl.NumberFormat("en-US");

const robloxCommand = new SlashCommandBuilder()
  .setName("roblox")
  .setDescription("look up roblox players")
  .addSubcommand((command) => command
    .setName("profile")
    .setDescription("show a roblox profile")
    .addStringOption((option) => option
      .setName("name")
      .setDescription("roblox username or user id")
      .setMaxLength(32)
      .setRequired(true)));

const groupCommand = new SlashCommandBuilder()
  .setName("group")
  .setDescription("look up a roblox group")
  .addStringOption((option) => option
    .setName("name")
    .setDescription("roblox group name or group id")
    .setMaxLength(100)
    .setRequired(true));

function text(value, limit = 100, empty = "unavailable") {
  const input = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!input) return empty;
  const visible = Array.from(input).slice(0, limit).join("");
  return escapeMarkdown(visible.replaceAll("<", "‹").replaceAll(">", "›")) +
    (visible.length < input.length ? "…" : "");
}

function formatDate(value) {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? time(Math.floor(milliseconds / 1000), "D") : "unavailable";
}

function count(value, label) {
  return Number.isSafeInteger(value) && value >= 0
    ? numbers.format(value) + " " + label
    : label + " unavailable";
}

function profileUrl(id) {
  return "https://www.roblox.com/users/" + id + "/profile";
}

function groupUrl(id) {
  return "https://www.roblox.com/communities/" + id;
}

function linkButton(label, url) {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
}

function profileLinks(id) {
  return new ActionRowBuilder().addComponents(
    linkButton("profile", profileUrl(id)),
    linkButton("inventory", "https://www.roblox.com/users/" + id + "/inventory"),
  );
}

function viewSelector(session, view) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(CARD_PREFIX + session.id + ":view")
      .addOptions(
        { label: "overview", value: "overview", default: view === "overview" },
        { label: "group view", value: "groups", default: view === "groups" },
      ),
  );
}

function groupPager(session, page, size) {
  const target = (index, direction) => CARD_PREFIX + session.id + ":page:" + ((index + size) % size) + ":" + direction;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel("‹ previous")
      .setCustomId(target(page - 1, "prev")).setDisabled(size === 1),
    new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel("next ›")
      .setCustomId(target(page + 1, "next")).setDisabled(size === 1),
  );
}

function buildOverview(session) {
  const { user, bio, history, friends, followers, following, primary, avatar, badges, rap } = session.profile;
  const created = Date.parse(user.created);
  const age = Number.isFinite(created) ? formatAccountAge(created) : "unavailable";
  const friendCount = friends.restrictedInUk
    ? "can't view friends bro 🇬🇧"
    : count(friends.count, friends.count === 1 ? "friend" : "friends");
  const primaryGroup = primary?.group;
  const group = primaryGroup
    ? "[" + text(primaryGroup.name) + "](" + groupUrl(primaryGroup.id) + ") · " + text(primary.role?.name)
    : primary ? "none" : "unavailable";
  const names = history?.data?.slice(0, 5).map(({ name }) => text(name));
  const previousNames = names?.length
    ? names.join(" · ") + (history.data.length > names.length || history.nextPageCursor ? " · …" : "")
    : names ? "none" : "unavailable";
  const latestBadges = badges?.length
    ? badges.map((badge) => "• " + text(badge.displayName || badge.name, 95)).join("\n")
    : badges ? "none" : "unavailable";

  return buildProfileCard({
    header: "## " + text(user.displayName || user.name) +
      "\n@" + text(user.name) + " · " + inlineId(user.id) + "\njoined " + formatDate(user.created),
    avatar,
    avatarDescription: "roblox avatar",
    sections: [
      [
        "**account age** · " + age,
        "**social** · " + friendCount + " · " + count(followers, followers === 1 ? "follower" : "followers") +
          " · " + count(following, "following"),
        "**primary group** · " + group,
        "**rap** · " + (rap === null ? "unavailable" : count(rap, "robux")),
      ].join("\n"),
      "**past usernames** · " + previousNames + "\n**bio** · " +
        (bio ? text(bio, 520) : "unavailable"),
      "**recent badges**\n" + latestBadges,
    ],
    actionRows: [viewSelector(session, "overview"), profileLinks(user.id)],
  });
}

function inlineId(id) {
  return "`" + id + "`";
}

function groupSections({ group, created, roles, role }) {
  const ownerId = group.owner?.userId ?? group.owner?.id;
  const ownerName = group.owner?.username ?? group.owner?.name;
  const summary = [
    "**members** · " + count(group.memberCount, group.memberCount === 1 ? "member" : "members"),
    "**created** · " + formatDate(created),
    "**owner** · " + (ownerId ? "[@" + text(ownerName, 80, String(ownerId)) + "](" + profileUrl(ownerId) + ")" : "none"),
  ];
  if (typeof group.publicEntryAllowed === "boolean") {
    summary.push("**joining** · " + (group.publicEntryAllowed ? "open" : "approval required"));
  }
  if (role) summary.push("**player role** · " + text(role.name) + " · rank " + role.rank);

  const highestRoles = roles?.filter(({ rank }) => rank > 0).sort((left, right) => right.rank - left.rank);
  const listed = highestRoles?.slice(0, 8).map((entry) =>
    "• " + text(entry.name, 75) + " · rank " + entry.rank +
    (Number.isSafeInteger(entry.memberCount) ? " · " + count(entry.memberCount, entry.memberCount === 1 ? "member" : "members") : ""),
  );
  const rolesDisplay = listed?.length
    ? listed.join("\n") + (highestRoles.length > listed.length ? "\n… " + (highestRoles.length - listed.length) + " more" : "")
    : listed ? "none" : "unavailable";
  return [
    summary.join("\n"),
    "**about** · " + text(group.description, 520, "no description"),
    "**roles**" + (highestRoles ? " · " + numbers.format(highestRoles.length) : "") + "\n" + rolesDisplay,
  ];
}

function buildGroupCard(details, session, page) {
  const { group, icon } = details;
  const title = "## [" + text(group.name) + "](" + groupUrl(group.id) + ")\n" + inlineId(group.id);
  const player = session?.profile.user;
  return buildProfileCard({
    header: player
      ? title + "\n-# @" + text(player.name) + " · group " + (page + 1) + " of " + session.profile.memberships.length
      : title,
    avatar: icon,
    avatarDescription: "roblox group icon",
    sections: groupSections(details),
    actionRows: session
      ? [viewSelector(session, "groups"), groupPager(session, page, session.profile.memberships.length), profileLinks(player.id)]
      : [new ActionRowBuilder().addComponents(linkButton("group", groupUrl(group.id)))],
  });
}

async function handleRobloxLookup(interaction) {
  await interaction.deferReply();
  const input = interaction.options.getString("name", true).trim();
  let result;
  try {
    result = interaction.commandName === groupCommand.name ? await getGroup(input) : await getProfile(input);
  } catch (error) {
    console.warn("roblox lookup failed", error.status || error.name);
    return interaction.editReply("couldnt reach roblox just now try again in a bit");
  }
  if (!result) {
    return interaction.editReply(interaction.commandName === groupCommand.name
      ? "couldnt find that group try its exact name or id"
      : "couldnt find that player try their username or id");
  }
  if (interaction.commandName === groupCommand.name) return interaction.editReply(buildGroupCard(result));

  const session = { id: interaction.id, requesterId: interaction.user.id, profile: result, groups: new Map() };
  cards.set(session.id, session);
  setTimeout(() => cards.delete(session.id), CARD_LIFETIME_MS).unref();
  return interaction.editReply(buildOverview(session));
}

function isRobloxView(interaction) {
  return (interaction.isStringSelectMenu() || interaction.isButton()) && interaction.customId.startsWith(CARD_PREFIX);
}

async function handleRobloxView(interaction) {
  const [id, action, requestedPage] = interaction.customId.slice(CARD_PREFIX.length).split(":");
  const session = cards.get(id);
  if (!session || session.requesterId !== interaction.user.id) {
    return interaction.reply({
      content: session ? "open your own roblox card to use these controls" : "this card expired run /roblox profile again",
      flags: MessageFlags.Ephemeral,
    });
  }

  if (action === "view" && interaction.values?.[0] === "overview") {
    return interaction.update(buildOverview(session));
  }

  const page = action === "page" ? Number(requestedPage) : 0;
  const memberships = session.profile.memberships;
  if (!memberships?.length) {
    const { user, avatar } = session.profile;
    return interaction.update(buildProfileCard({
      header: "## " + text(user.displayName || user.name) + "\n@" + text(user.name),
      avatar,
      avatarDescription: "roblox avatar",
      sections: [memberships ? "no group memberships" : "group memberships are unavailable"],
      actionRows: [viewSelector(session, "groups"), profileLinks(user.id)],
    }));
  }

  const membership = Number.isSafeInteger(page) ? memberships[page] : undefined;
  if (!membership) {
    return interaction.reply({ content: "that group page is unavailable", flags: MessageFlags.Ephemeral });
  }
  await interaction.deferUpdate();
  if (!session.groups.has(page)) session.groups.set(page, getGroup(null, membership));
  let details;
  try {
    details = await session.groups.get(page);
  } catch (error) {
    session.groups.delete(page);
    console.warn("roblox group page failed", error.status || error.name);
    return interaction.followUp({ content: "couldnt load that group just now", flags: MessageFlags.Ephemeral });
  }
  return interaction.editReply(buildGroupCard(details, session, page));
}

module.exports = { robloxCommand, groupCommand, handleRobloxLookup, handleRobloxView, isRobloxView };
