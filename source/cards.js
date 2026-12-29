const {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require("discord.js");

const WHITELISTS_PREFIX = "whitelists:";

function whitelistBackButton(tab, page) {
  return new ButtonBuilder()
    .setStyle(ButtonStyle.Secondary)
    .setLabel("back")
    .setCustomId(`${WHITELISTS_PREFIX}${tab}:${page}`);
}

function buildProfileCard({ header, avatar, avatarDescription, sections, actionRows = [] }) {
  const card = new ContainerBuilder();
  const title = new TextDisplayBuilder().setContent(header);
  if (avatar) {
    card.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(title)
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatar).setDescription(avatarDescription)));
  } else {
    card.addTextDisplayComponents(title);
  }
  for (const section of sections) {
    card.addSeparatorComponents(new SeparatorBuilder().setDivider(true))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(section));
  }
  if (actionRows.length) {
    card.addSeparatorComponents(new SeparatorBuilder().setDivider(true))
      .addActionRowComponents(...actionRows);
  }

  return {
    flags: MessageFlags.IsComponentsV2,
    components: [card],
    allowedMentions: { parse: [] },
  };
}

function formatAccountAge(createdTimestamp) {
  const days = Math.max(0, Math.floor((Date.now() - createdTimestamp) / 86_400_000));
  if (days < 365) return `${days} ${days === 1 ? "day" : "days"}`;
  const years = Number((days / 365.2425).toFixed(1));
  return `${years} ${years === 1 ? "year" : "years"}`;
}

module.exports = { buildProfileCard, formatAccountAge, whitelistBackButton, WHITELISTS_PREFIX };
