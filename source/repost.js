const { MessageFlags } = require("discord.js");
const { HTTP_URL_TEXT } = require("./urls");

const COBALT_WEB_URL = "https://cobalt.meowing.de/";
const DEFAULT_UPLOAD_LIMIT = 10 * 1024 * 1024;
const MAX_DOWNLOAD_SIZE = 50 * 1024 * 1024;
const POSTED_URL = new RegExp(HTTP_URL_TEXT, "i");

function cobaltLink(source) {
  const encoded = encodeURIComponent(source).replaceAll("(", "%28").replaceAll(")", "%29");
  const url = COBALT_WEB_URL + "#" + encoded;
  return url.length <= 1800
    ? `[open in cobalt](${url})`
    : `[open cobalt](${COBALT_WEB_URL}) and paste your link`;
}

async function resolveCobaltVideo(api, source) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (process.env.COBALT_API_KEY) {
    headers.Authorization = `Api-Key ${process.env.COBALT_API_KEY}`;
  }
  const response = await fetch(api, {
    method: "POST",
    headers,
    body: JSON.stringify({
      url: source.href,
      alwaysProxy: true,
      localProcessing: "disabled",
      videoQuality: "720",
    }),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json().catch(() => null);
  const code = result?.error?.code;
  if (response.status === 429) {
    return { error: "cobalt is busy rn try again in a bit" };
  }
  if ([401, 403].includes(response.status) || typeof code === "string" && code.startsWith("api.auth.")) {
    return { error: "cobalt wants you to verify in your browser" };
  }
  if (!response.ok || result?.status === "error") {
    return { error: "cobalt couldnt get that one" };
  }

  let media = result?.status === "tunnel" ? result : null;
  if (result?.status === "picker" && Array.isArray(result.picker)) {
    const videos = result.picker.filter((item) => item?.type === "video");
    if (videos.length > 1) return { error: "theres more than one video in that post" };
    media = videos[0];
  }

  const tunnel = URL.parse(media?.url || "");
  const tunnelPath = api.pathname.replace(/\/$/, "") + "/tunnel";
  // Only fetch Cobalt's own file tunnel. Never forward the API key to media URLs.
  if (!tunnel || tunnel.origin !== api.origin || tunnel.pathname !== tunnelPath ||
      tunnel.username || tunnel.password) {
    return { error: "cobalt didnt give me a video i could attach" };
  }

  const filename = typeof media.filename === "string"
    ? media.filename.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim()
    : "";
  return { tunnel, filename: filename || "video.mp4" };
}

async function fetchVideo(tunnel, limit) {
  const response = await fetch(tunnel, {
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return { error: "cobalt couldnt finish the download" };
  }

  const type = response.headers.get("content-type")?.split(";")[0];
  if (type && !type.startsWith("video/") && type !== "application/octet-stream") {
    await response.body.cancel();
    return { error: "cobalt didnt find a video in that link" };
  }

  if (Number(response.headers.get("content-length")) > limit) {
    await response.body.cancel();
    return { error: "that video is way too big to attach here" };
  }

  let size = 0;
  const chunks = [];
  // Exiting the loop early cancels the response stream, including chunked downloads.
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) return { error: "that video is too big to attach here" };
    chunks.push(chunk);
  }

  return size > 0
    ? { attachment: Buffer.concat(chunks, size) }
    : { error: "cobalt sent me an empty file :(" };
}

async function attachVideo(interaction, url, { privateReply, publicReply = false }) {
  const fallbackFlags = (privateReply ?? !publicReply) ? MessageFlags.Ephemeral : undefined;
  const source = URL.parse(url.trim());
  if (!source || !["https:", "http:"].includes(source.protocol) ||
      source.username || source.password) {
    return interaction.reply({
      content: "bro send me a valid public video link",
      flags: fallbackFlags,
    });
  }

  const link = cobaltLink(source.href);
  const api = URL.parse(process.env.COBALT_API_URL || "");
  const isLocalApi = api?.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(api.hostname);
  if (!api || (api.protocol !== "https:" && !isLocalApi) || api.username || api.password ||
      api.search || api.hash) {
    return interaction.reply({
      content: `i cant attach it here yet but you can look here ${link}`,
      flags: fallbackFlags,
    });
  }

  const startedAt = performance.now();
  await interaction.deferReply(privateReply ? { flags: MessageFlags.Ephemeral } : {});
  let failure;
  try {
    const media = await resolveCobaltVideo(api, source);
    failure = media.error;
    if (!failure) {
      const limit = Math.min(interaction.attachmentSizeLimit || DEFAULT_UPLOAD_LIMIT, MAX_DOWNLOAD_SIZE);
      const file = await fetchVideo(media.tunnel, limit);
      failure = file.error;
      if (!failure) {
        const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
        return await interaction.editReply({
          content: `-# attached video, took ${seconds} seconds.`,
          files: [{ attachment: file.attachment, name: media.filename }],
        });
      }
    }
  } catch {
    failure = "sry i couldnt get or attach that video";
  }

  return interaction.editReply({ content: `${failure}\n${link}` });
}

function handleRepost(interaction, { publicReply = false } = {}) {
  const url = interaction.options.getString("url", true);
  const privateReply = interaction.options.getBoolean("private");
  return attachVideo(interaction, url, { privateReply, publicReply });
}

function handleDownloadMedia(interaction) {
  const match = POSTED_URL.exec(interaction.targetMessage?.content || "");
  if (!match) {
    return interaction.reply({
      content: "bro theres no link in that message",
      flags: MessageFlags.Ephemeral,
    });
  }

  const [link] = match;
  const following = match.input[match.index + link.length] || "";
  const url = /[>)|\x60]/.test(following) ? link : link.replace(/[.,!?;:]+$/, "");
  return attachVideo(interaction, url, { privateReply: true });
}

module.exports = { handleRepost, handleDownloadMedia };
