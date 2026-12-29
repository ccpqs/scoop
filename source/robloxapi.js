const THUMBNAIL_OPTIONS = { size: "150x150", format: "Png", isCircular: "false" };

async function getJson(service, path, { query, body, key, signal = AbortSignal.timeout(8000) } = {}) {
  const url = new URL(path, "https://" + service + ".roblox.com");
  if (query) url.search = new URLSearchParams(query);
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (key) headers["x-api-key"] = key;

  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error("Roblox request failed");
    error.status = response.status;
    error.detail = result?.errors?.[0]?.message;
    throw error;
  }
  if (!result) throw new Error("Roblox returned an invalid response");
  return result;
}

function optional(request) {
  return request.catch(() => null);
}

function missingAsNull(error) {
  if ([400, 404].includes(error.status)) return null;
  throw error;
}

function isRobloxId(value) {
  return /^[0-9]+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

async function findUser(input) {
  const name = input.replace(/^@/, "");
  let id;
  if (/^\d+$/.test(name)) {
    if (!isRobloxId(name)) return null;
    id = Number(name);
  } else {
    if (!/^[a-z0-9_]{1,20}$/i.test(name)) return null;
    const result = await getJson("users", "/v1/usernames/users", {
      body: { usernames: [name], excludeBannedUsers: false },
    });
    id = result.data?.[0]?.id;
  }
  if (!isRobloxId(id)) return null;
  return getJson("users", "/v1/users/" + id).catch(missingAsNull);
}

async function getFriendCount(id) {
  try {
    const { count } = await getJson("friends", "/v1/users/" + id + "/friends/count");
    return { count };
  } catch (error) {
    // An ordinary missing count does not identify the account's region.
    const restrictedInUk = error.status === 403 &&
      /\bUK\b|United Kingdom|Online Safety Act/i.test(error.detail || "");
    return { restrictedInUk };
  }
}

async function getBadges(id, key) {
  if (!key) return null;
  const result = await getJson("badges", "/v1/users/" + id + "/badges", {
    key, query: { sortOrder: "Desc", limit: "10" },
  });
  return result.data?.slice(0, 3) ?? null;
}

async function getRap(id, key) {
  const signal = AbortSignal.timeout(9500);
  let cursor = "";
  let total = 0;
  for (let page = 0; page < 20; page++) {
    const result = await getJson("inventory", "/v1/users/" + id + "/assets/collectibles", {
      key, signal, query: { limit: "100", cursor },
    });
    if (!Array.isArray(result.data)) return null;
    for (const { recentAveragePrice } of result.data) {
      if (!Number.isSafeInteger(recentAveragePrice) || recentAveragePrice < 0) return null;
      total += recentAveragePrice;
    }
    if (!result.nextPageCursor) return total;
    if (result.nextPageCursor === cursor) return null;
    cursor = result.nextPageCursor;
  }
  return null;
}

async function getInventoryStats(id, key) {
  const visibility = await optional(getJson("inventory", "/v1/users/" + id + "/can-view-inventory"));
  if (visibility?.canView !== true) return { badges: null, rap: null };
  const [badges, rap] = await Promise.all([optional(getBadges(id, key)), optional(getRap(id, key))]);
  return { badges, rap };
}

async function getProfile(input) {
  const user = await findUser(input);
  if (!user) return null;
  const id = user.id;
  const key = process.env.ROBLOX_API_KEY?.trim();
  const [history, friends, followers, following, primary, memberships, avatar, inventory, cloudUser] = await Promise.all([
    optional(getJson("users", "/v1/users/" + id + "/username-history", {
      query: { limit: "10", sortOrder: "Desc" },
    })),
    getFriendCount(id),
    optional(getJson("friends", "/v1/users/" + id + "/followers/count")),
    optional(getJson("friends", "/v1/users/" + id + "/followings/count")),
    optional(getJson("groups", "/v1/users/" + id + "/groups/primary/role")),
    optional(getJson("groups", "/v1/users/" + id + "/groups/roles")),
    optional(getJson("thumbnails", "/v1/users/avatar-bust", {
      query: { ...THUMBNAIL_OPTIONS, userIds: id },
    })),
    getInventoryStats(id, key),
    key && !user.description?.trim() ? optional(getJson("apis", "/cloud/v2/users/" + id, { key })) : null,
  ]);
  return {
    user,
    bio: cloudUser?.description ?? user.description?.trim(),
    history,
    friends,
    followers: followers?.count,
    following: following?.count,
    primary,
    memberships: memberships?.data?.filter(({ group }) => isRobloxId(group?.id)) ?? null,
    avatar: avatar?.data?.[0]?.imageUrl,
    badges: inventory.badges,
    rap: inventory.rap,
  };
}

async function searchGroups(input) {
  const result = await getJson("groups", "/v1/groups/search", {
    query: { keyword: input, limit: "25" },
  });
  return result.data ?? [];
}

async function findGroup(input) {
  if (/^\d+$/.test(input)) return isRobloxId(input) ? { id: Number(input) } : null;
  if (!input || input.length > 100) return null;
  const matches = await searchGroups(input);
  return matches.find(({ id, name }) => isRobloxId(id) && name.toLowerCase() === input.toLowerCase());
}

async function getGroup(input, membership) {
  const match = membership?.group ?? await findGroup(input);
  if (!match) return null;
  const { id } = match;
  const [group, metadata, roles, icon] = await Promise.all([
    membership?.group ?? getJson("groups", "/v1/groups/" + id).catch(missingAsNull),
    match.created ? null : optional(getJson("groups", "/v2/groups", { query: { groupIds: id } })),
    optional(getJson("groups", "/v1/groups/" + id + "/roles")),
    optional(getJson("thumbnails", "/v1/groups/icons", {
      query: { ...THUMBNAIL_OPTIONS, groupIds: id },
    })),
  ]);
  if (!group) return null;
  let created = match.created ?? metadata?.data?.find((entry) => entry.id === id)?.created;
  if (!created) {
    const matches = await optional(searchGroups(group.name));
    created = matches?.find((entry) => entry.id === id)?.created;
  }
  return {
    group,
    created,
    roles: roles?.roles,
    icon: icon?.data?.[0]?.imageUrl,
    role: membership?.role,
  };
}

module.exports = { getProfile, getGroup };
