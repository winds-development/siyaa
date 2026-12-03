require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, EmbedBuilder, MessageFlags, AttachmentBuilder, ActivityType, ComponentType,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize,
  MediaGalleryBuilder, MediaGalleryItemBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
} = require('discord.js');
const shoukakuLib = require('shoukaku');
const { Shoukaku, Connectors } = shoukakuLib;
const State = shoukakuLib.State || {};
const { drawCard, loadArt } = require('./card');

const PREFIX = process.env.PREFIX || '.';
const AUTOPLAY_DEFAULT = (process.env.AUTOPLAY_DEFAULT || 'true') === 'true';
const IDLE_LEAVE_MS = 2 * 60 * 1000;
const STATUS_TEXT = process.env.STATUS_TEXT || 'Good Listeners';

// ───────────── keep-alive web server (Render needs an open port; ping it with UptimeRobot) ─────────────
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Music bot is running');
}).listen(process.env.PORT || 3000, () => console.log(`🌐 Web server on port ${process.env.PORT || 3000}`));

// ───────────── client + lavalink ─────────────
// Device badge shown on the avatar instead of the plain status dot (VR headset icon like F.R.I.D.A.Y).
// Change with env DEVICE_BADGE: 'Discord VR' (VR icon, default), 'Discord Android' / 'Discord iOS' (phone icon).
// Note: 'Discord Client' / 'Discord Web' / 'Discord Embedded' show a plain dot.
const DEVICE_BADGE = process.env.DEVICE_BADGE || 'Discord VR';
try {
  const wsPath = require.resolve('@discordjs/ws', { paths: [require.resolve('discord.js')] });
  const { DefaultWebSocketManagerOptions } = require(wsPath);
  DefaultWebSocketManagerOptions.identifyProperties.browser = DEVICE_BADGE;
  DefaultWebSocketManagerOptions.identifyProperties.device = DEVICE_BADGE;
  console.log('📟 Device badge:', JSON.stringify(DefaultWebSocketManagerOptions.identifyProperties));
} catch (e) {
  console.warn('Could not set device badge:', e.message);
}

const client = new Client({
  ws: { properties: { browser: DEVICE_BADGE, device: DEVICE_BADGE } },
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
  ],
});

// Free public Lavalink v4 nodes (several, so the bot keeps working if one is down).
// Override with LAVALINK_NODES (JSON) or a single node via LAVALINK_HOST/PASSWORD/SECURE.
const DEFAULT_NODES = [
  { name: 'Heaven-IN', url: 'lavalink.heavencloud.in:443',    auth: 'heavencloud', secure: true },
  { name: 'Heaven-SG', url: 'sg.lavalink.heavencloud.in:443', auth: 'heavencloud', secure: true },
  { name: 'Heaven-US', url: 'us.lavalink.heavencloud.in:443', auth: 'heavencloud', secure: true },
  { name: 'Heaven-EU', url: 'eu.lavalink.heavencloud.in:443', auth: 'heavencloud', secure: true },
  { name: 'Nazha-US',  url: 'lavalink.nazha.online:443',      auth: 'nazhafreelava', secure: true },
  { name: 'Nazha-SG3', url: 'sg-3.nazha.online:443',          auth: 'https://discord.gg/XeSCnk57ZF', secure: true },
  { name: 'Millo-1',   url: 'lava-v4.millohost.my.id:443',    auth: 'https://discord.gg/mjS5J2K3ep', secure: true },
  { name: 'Millo-2',   url: 'lava4.millohost.my.id:443',      auth: 'https://discord.gg/mjS5J2K3ep', secure: true },
  { name: 'Jirayu',    url: 'lavalink.jirayu.net:443',        auth: 'youshallnotpass', secure: true },
];

function loadNodes() {
  if (process.env.LAVALINK_NODES) {
    try {
      const arr = JSON.parse(process.env.LAVALINK_NODES);
      if (Array.isArray(arr) && arr.length) return arr;
    } catch { console.error('❌ LAVALINK_NODES is not valid JSON, using default nodes'); }
  }
  if (process.env.LAVALINK_HOST) {
    return [{
      name: process.env.LAVALINK_NAME || 'Custom',
      url: process.env.LAVALINK_HOST,
      auth: process.env.LAVALINK_PASSWORD || 'youshallnotpass',
      secure: process.env.LAVALINK_SECURE === 'true',
    }];
  }
  return DEFAULT_NODES;
}

const shoukaku = new Shoukaku(new Connectors.DiscordJS(client), loadNodes(),
  { moveOnDisconnect: true, resume: true, reconnectTries: 100, reconnectInterval: 5 });

let clientReady = false, nodeReady = false, restored = false;
function tryRestore() {
  if (clientReady && nodeReady && !restored) {
    restored = true;
    restore247().catch(console.error);
  }
}
shoukaku.on('ready', (name) => { console.log(`✅ Lavalink node "${name}" connected`); nodeReady = true; tryRestore(); });
const lastNodeErr = new Map();
shoukaku.on('error', (name, err) => {
  const now = Date.now();
  if (now - (lastNodeErr.get(name) || 0) < 60000) return; // log each node's error at most once a minute
  lastNodeErr.set(name, now);
  console.error(`❌ Node ${name} error:`, err.message);
});
shoukaku.on('close', (name, code) => console.warn(`⚠️ Node ${name} closed (${code})`));
shoukaku.on('disconnect', (name) => console.warn(`⚠️ Node ${name} disconnected`));

// ───────────── saved 24/7 settings ─────────────
const DATA_FILE = path.join(__dirname, 'data.json');
let data = { stay247: {} };
try { data = { stay247: {}, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; } catch {}
const saveData = () => { try { fs.writeFileSync(DATA_FILE, JSON.stringify(data)); } catch {} };
// AUTO_JOIN="guildId:voiceChannelId[:textChannelId],..." keeps 24/7 even after Render restarts
for (const part of (process.env.AUTO_JOIN || '').split(',').map((s) => s.trim()).filter(Boolean)) {
  const [g, v, t] = part.split(':');
  if (g && v) data.stay247[g] = { voice: v, text: t || data.stay247[g]?.text };
}
const is247 = (guildId) => !!data.stay247[guildId];

// ───────────── custom emojis ─────────────
const E = (s) => {
  const m = s.match(/^<(a?):(\w+):(\d+)>$/);
  return { animated: !!m[1], name: m[2], id: m[3] };
};
const EMOJI = {
  replay:  E('<:Spotify_Refresh:1545372548768735242>'),
  prev:    E('<:Spotify_Previous:1500400948780994671>'),
  pause:   E('<:Spotify_Pause:1545367535673679933>'),
  next:    E('<:Spotify_Next:1545369216729747527>'),
  queue:   E('<:Spotify_Queue:1545369789982056528>'),
  shuffle: E('<:Spotify_Shuffle:1500401006742208593>'),
  rew:     E('<:nextpage:1545370114466123857>'),
  stop:    E('<:emoji_50:1545382946364727296>'),
  fwd:     E('<:lastpage:1545372852637671536>'),
  loop:    E('<:Spotify_Repeat:1545370665060671538>'),
};

// ───────────── help-centre emojis (swap here if you like) ─────────────
const PINK = '<:pinkribbonbloom:1577259121223401555>';   // replaces bullet points
const MAIN_EMOJI = '<:emoji_1:1577259320142463026>';     // shown above the categories
const NAV = {                                              // help buttons
  prev: E('<:Spotify_Previous:1500400948780994671>'),
  del:  E('<:Trash:1550881879371153568>'),
  next: E('<:Spotify_Next:1545369216729747527>'),
};
const SUPPORT_URL = process.env.SUPPORT_URL || '';        // optional support server link

// ───────────── audio filters ─────────────
const bands = (from, to, gain) => Array.from({ length: to - from + 1 }, (_, i) => ({ band: from + i, gain }));
const FILTERS = {
  none:      { label: 'Normal (reset)', emoji: '🔄', value: null },
  bass:      { label: 'Bass Boost', emoji: '🔊', value: { equalizer: [{ band: 0, gain: 0.3 }, { band: 1, gain: 0.25 }, { band: 2, gain: 0.18 }, { band: 3, gain: 0.1 }, { band: 4, gain: 0.05 }] } },
  treble:    { label: 'Treble Boost', emoji: '🎼', value: { equalizer: bands(9, 13, 0.2) } },
  nightcore: { label: 'Nightcore', emoji: '⚡', value: { timescale: { speed: 1.2, pitch: 1.2, rate: 1.0 } } },
  vapor:     { label: 'Vaporwave', emoji: '🌴', value: { timescale: { speed: 0.85, pitch: 0.8, rate: 1.0 } } },
  '8d':      { label: '8D Audio', emoji: '🎧', value: { rotation: { rotationHz: 0.2 } } },
  karaoke:   { label: 'Karaoke', emoji: '🎤', value: { karaoke: { level: 1.0, monoLevel: 1.0, filterBand: 220.0, filterWidth: 100.0 } } },
  tremolo:   { label: 'Tremolo', emoji: '〰️', value: { tremolo: { frequency: 4.0, depth: 0.75 } } },
  vibrato:   { label: 'Vibrato', emoji: '🎻', value: { vibrato: { frequency: 4.0, depth: 0.75 } } },
  soft:      { label: 'Soft (low pass)', emoji: '🌙', value: { lowPass: { smoothing: 20.0 } } },
};

// ───────────── state ─────────────
const states = new Map();   // guildId -> state
const joining = new Map();  // guildId -> Promise

const embed = (desc) => new EmbedBuilder().setColor(0x5865f2).setDescription(desc);
const reply = (message, text) => message.reply({ embeds: [embed(text)], allowedMentions: { repliedUser: false } }).catch(() => {});
const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
};
function parseTime(s) {
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10) * 1000;
  const parts = s.split(':').map(Number);
  if (parts.some(isNaN) || parts.length > 3) return null;
  return parts.reduce((a, p) => a * 60 + p, 0) * 1000;
}
const fmtUptime = (sec) => {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
};

// ───────────── Now Playing card ─────────────
function controlRows(st) {
  const btn = (id, style) => new ButtonBuilder().setCustomId(`mp:${id}`).setEmoji(EMOJI[id]).setStyle(style);
  const S = ButtonStyle.Secondary;
  const row1 = new ActionRowBuilder().addComponents(
    btn('replay', S), btn('prev', S),
    btn('pause', st.paused ? ButtonStyle.Primary : ButtonStyle.Success),
    btn('next', S), btn('queue', S),
  );
  const row2 = new ActionRowBuilder().addComponents(
    btn('shuffle', S), btn('rew', S), btn('stop', ButtonStyle.Danger), btn('fwd', S),
    btn('loop', st.loop === 'track' ? ButtonStyle.Primary : S),
  );
  const select = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('mp:filter')
      .setPlaceholder('🎛️ Select an audio filter...')
      .addOptions(Object.entries(FILTERS).map(([value, f]) => ({ label: f.label, value }))),
  );
  return [row1, row2, select];
}

async function buildCard(st) {
  const t = st.current;
  if (t._art === undefined) t._art = await loadArt(t.info.artworkUrl);
  const png = await drawCard({
    title: t.info.title, author: t.info.author, art: t._art,
    length: t.info.length, isStream: t.info.isStream,
    volume: st.volume, queue: st.queue.length, loop: st.loop,
    source: t.info.sourceName, requester: t.requester, paused: st.paused, autoplay: st.autoplay,
  });
  const fileName = `card-${Date.now()}.png`;
  const file = new AttachmentBuilder(png, { name: fileName });
  const sep = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
  const title = t.info.title.replace(/[\[\]]/g, '');
  const heading = t.info.uri ? `## Now Playing: [${title}](${t.info.uri})` : `## Now Playing: ${title}`;
  const [row1, row2, select] = controlRows(st);

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(heading))
    .addSeparatorComponents(sep())
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${fileName}`)))
    .addSeparatorComponents(sep())
    .addActionRowComponents(row1)
    .addActionRowComponents(row2)
    .addActionRowComponents(select)
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`Requested by ${t.requester || 'Unknown'} | ${client.user.username}`));
  return { components: [container], files: [file], flags: MessageFlags.IsComponentsV2 };
}

async function sendCard(st) {
  if (!st.current || !st.textChannel) return;
  const old = st.cardMsg;
  st.cardMsg = null;
  old?.delete().catch(() => {});
  try {
    st.cardMsg = await st.textChannel.send(await buildCard(st));
  } catch (e) {
    console.error('sendCard failed:', e.message);
  }
}

async function refreshCard(st) {
  if (!st.cardMsg || !st.current) return;
  if (st.refreshing) { st.dirty = true; return; }
  st.refreshing = true;
  try {
    do {
      st.dirty = false;
      const payload = await buildCard(st);
      payload.attachments = [];
      await st.cardMsg.edit(payload);
    } while (st.dirty);
  } catch (e) {
    console.error('refreshCard failed:', e.message);
  }
  st.refreshing = false;
}

// ───────────── playback logic ─────────────
async function autoplayTrack(st, last) {
  const node = st.player.node;
  const played = new Set([...st.history, last].map((t) => t.info.identifier));
  const pick = (tracks) => {
    const c = tracks.filter((t) => !played.has(t.info.identifier));
    return c.length ? c[Math.floor(Math.random() * Math.min(c.length, 8))] : null;
  };
  try {
    if (last.info.sourceName === 'youtube') {
      const id = last.info.identifier;
      const res = await node.rest.resolve(`https://www.youtube.com/watch?v=${id}&list=RD${id}`);
      if (res?.loadType === 'playlist') {
        const t = pick(res.data.tracks);
        if (t) return t;
      }
    }
  } catch {}
  try {
    const res = await node.rest.resolve(`ytsearch:${last.info.author} ${last.info.title}`);
    if (res?.loadType === 'search') return pick(res.data);
  } catch {}
  return null;
}

async function playNext(guildId) {
  const st = states.get(guildId);
  if (!st) return;
  clearTimeout(st.idleTimer);

  const manual = st.manual, skipPush = st.skipPush, halted = st.halt;
  st.manual = false; st.skipPush = false; st.halt = false;

  const prevT = st.current;
  let next;
  if (!manual && !halted && st.loop === 'track' && prevT) {
    next = prevT;
  } else {
    if (prevT && !skipPush) {
      st.history.push(prevT);
      if (st.history.length > 50) st.history.shift();
      if (st.loop === 'queue' && !halted) st.queue.push(prevT);
    }
    next = st.queue.shift();
    if (!next && st.autoplay && prevT && !halted) {
      next = await autoplayTrack(st, prevT);
      if (next) next.requester = prevT.requester;
    }
  }

  if (!next) {
    st.current = null;
    st.paused = false;
    const old = st.cardMsg;
    st.cardMsg = null;
    old?.delete().catch(() => {});
    st.textChannel?.send({ embeds: [embed('✅ Queue ended.')] }).catch(() => {});
    if (!is247(guildId)) st.idleTimer = setTimeout(() => cleanup(guildId), IDLE_LEAVE_MS);
    return;
  }

  st.current = next;
  st.paused = false;
  try {
    await st.player.playTrack({ track: { encoded: next.encoded } });
  } catch (e) {
    console.error('playTrack failed:', e.message);
    st.textChannel?.send({ embeds: [embed('❌ Could not play that track.')] }).catch(() => {});
    st.current = null;
    return;
  }
  if (next !== prevT) await sendCard(st);
}

function ensureState(guild, voiceChannelId, textChannel) {
  const existing = states.get(guild.id);
  if (existing) return Promise.resolve(existing);
  if (joining.has(guild.id)) return joining.get(guild.id);

  const p = (async () => {
    const player = await shoukaku.joinVoiceChannel({
      guildId: guild.id, channelId: voiceChannelId, shardId: guild.shardId ?? 0, deaf: true,
    });
    const st = {
      player, channelId: voiceChannelId,
      queue: [], history: [], current: null,
      loop: 'off', autoplay: AUTOPLAY_DEFAULT, paused: false, volume: 100,
      textChannel, cardMsg: null,
      manual: false, skipPush: false, halt: false, idleTimer: null,
    };
    states.set(guild.id, st);
    const gid = guild.id;

    player.on('end', (d) => {
      if (d.reason === 'replaced' || d.reason === 'cleanup') return;
      playNext(gid).catch(console.error);
    });
    player.on('stuck', () => playNext(gid).catch(console.error));
    player.on('exception', (e) => {
      console.error('Track exception:', e?.exception?.message);
      st.textChannel?.send({ embeds: [embed('❌ Track failed, skipping...')] }).catch(() => {});
      playNext(gid).catch(console.error);
    });
    player.on('closed', () => {
      cleanup(gid);
      if (is247(gid)) setTimeout(() => rejoin247(gid), 5000);
    });

    if (!is247(gid)) st.idleTimer = setTimeout(() => { if (!st.current) cleanup(gid); }, IDLE_LEAVE_MS);
    return st;
  })();
  joining.set(guild.id, p);
  p.finally(() => joining.delete(guild.id)).catch(() => {});
  return p;
}

function cleanup(guildId) {
  const st = states.get(guildId);
  if (st) {
    clearTimeout(st.idleTimer);
    st.cardMsg?.delete().catch(() => {});
  }
  states.delete(guildId);
  shoukaku.leaveVoiceChannel(guildId).catch(() => {});
}

async function rejoin247(guildId) {
  const e = data.stay247[guildId];
  if (!e || states.has(guildId)) return;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;
  try {
    await ensureState(guild, e.voice, e.text ? guild.channels.cache.get(e.text) : null);
    console.log(`🔁 24/7 rejoined voice in ${guild.name}`);
  } catch (err) {
    console.error(`24/7 rejoin failed in ${guildId}:`, err.message);
    setTimeout(() => rejoin247(guildId), 15000);
  }
}

async function restore247() {
  for (const guildId of Object.keys(data.stay247)) await rejoin247(guildId);
}

async function stopPlayback(guildId) {
  const st = states.get(guildId);
  if (!st) return;
  if (!is247(guildId)) return cleanup(guildId);
  st.queue = [];
  st.halt = true;
  await st.player.stopTrack().catch(() => {});
}

async function seekBy(st, delta) {
  const t = st.current;
  if (!t || !t.info.isSeekable) return false;
  const pos = Math.max(0, Math.min(st.player.position + delta, t.info.length - 1000));
  await st.player.seekTo(pos);
  return true;
}
async function seekTo(st, ms) {
  const t = st.current;
  if (!t || !t.info.isSeekable) return false;
  await st.player.seekTo(Math.max(0, Math.min(ms, t.info.length - 1000)));
  return true;
}
function shuffleQueue(q) {
  for (let i = q.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [q[i], q[j]] = [q[j], q[i]];
  }
}
async function skipCurrent(st) { st.manual = true; await st.player.stopTrack(); }
async function playPrevious(st) {
  const prev = st.history.pop();
  if (!prev) return seekTo(st, 0);
  st.queue.unshift(st.current);
  st.queue.unshift(prev);
  st.skipPush = true;
  st.manual = true;
  await st.player.stopTrack();
  return true;
}
async function setPaused(st, v) { st.paused = v; await st.player.setPaused(v); await refreshCard(st); }
async function setLoop(st, mode) { st.loop = mode; await refreshCard(st); }
async function setVolume(st, v) { st.volume = v; await st.player.setGlobalVolume(v); await refreshCard(st); }
async function applyFilter(st, key) {
  const f = FILTERS[key];
  if (!f) return false;
  if (f.value) await st.player.setFilters(f.value);
  else await st.player.clearFilters();
  st.filter = key;
  return true;
}

// ───────────── buttons & dropdown on the card ─────────────
client.on('interactionCreate', async (i) => {
  if ((i.isButton() || i.isStringSelectMenu()) && i.customId.startsWith('help:')) return handleHelp(i);
  if (!(i.isButton() || i.isStringSelectMenu()) || !i.customId.startsWith('mp:')) return;
  const eph = (text) => i.reply({ embeds: [embed(text)], flags: MessageFlags.Ephemeral }).catch(() => {});

  const st = states.get(i.guildId);
  if (!st || !st.current) return eph('❌ Nothing is playing.');
  if (i.member?.voice?.channelId !== st.channelId) return eph('❌ Join my voice channel to use these controls.');

  const action = i.customId.slice(3);
  try {
    if (i.isStringSelectMenu()) {
      await i.deferUpdate();
      await applyFilter(st, i.values[0]);
      await refreshCard(st);
      return;
    }
    switch (action) {
      case 'queue': {
        const lines = st.queue.slice(0, 10).map((t, n) => `**${n + 1}.** ${t.info.title} \`${fmt(t.info.length)}\``);
        const more = st.queue.length > 10 ? `\n…and ${st.queue.length - 10} more` : '';
        return eph(`🎶 **Now:** ${st.current.info.title}\n\n${lines.join('\n') || 'No upcoming tracks.'}${more}`);
      }
      case 'shuffle':
        if (st.queue.length < 2) return eph('❌ Not enough tracks to shuffle.');
        shuffleQueue(st.queue);
        return eph('🔀 Queue shuffled.');
      case 'prev': await i.deferUpdate(); return void (await playPrevious(st));
      case 'replay': await i.deferUpdate(); return void (await seekTo(st, 0));
      case 'next': await i.deferUpdate(); return void (await skipCurrent(st));
      case 'rew': await i.deferUpdate(); return void (await seekBy(st, -10000));
      case 'fwd': await i.deferUpdate(); return void (await seekBy(st, 10000));
      case 'pause': await i.deferUpdate(); return void (await setPaused(st, !st.paused));
      case 'loop': await i.deferUpdate(); return void (await setLoop(st, st.loop === 'track' ? 'off' : 'track'));
      case 'stop': await i.deferUpdate(); return void (await stopPlayback(i.guildId));
    }
  } catch (e) {
    console.error('interaction error:', e);
  }
});

// ───────────── queue helpers ─────────────
async function addToQueue(message, tracks, { next = false } = {}) {
  const vc = message.member.voice.channelId;
  if (!vc) return reply(message, '❌ Join a voice channel first.');
  const existing = states.get(message.guild.id);
  if (existing && existing.channelId !== vc) return reply(message, '❌ I am already playing in another voice channel.');

  const st = await ensureState(message.guild, vc, message.channel);
  st.textChannel = message.channel;
  st.halt = false;
  const who = message.member.displayName;
  for (const t of tracks) t.requester = who;
  if (next) st.queue.unshift(...tracks); else st.queue.push(...tracks);

  if (st.current) {
    const info = tracks.length > 1 ? `📃 Added **${tracks.length}** tracks to the queue` : `➕ Added **${tracks[0].info.title}**${next ? ' (plays next)' : ''}`;
    await reply(message, info);
    await refreshCard(st);
  } else {
    await playNext(message.guild.id);
  }
}

async function resolveQuery(message, query) {
  const node = shoukaku.getIdealNode();
  if (!node) { await reply(message, '❌ Lavalink node is not connected right now.'); return null; }
  const id = /^https?:\/\//.test(query) ? query : `ytsearch:${query}`;
  const res = await node.rest.resolve(id);
  if (!res || res.loadType === 'empty') { await reply(message, '❌ No results found.'); return null; }
  if (res.loadType === 'error') { await reply(message, `❌ ${res.data?.message || 'Load failed'}`); return null; }
  if (res.loadType === 'playlist') return { tracks: res.data.tracks, playlist: res.data.info.name };
  if (res.loadType === 'search') return { tracks: [res.data[0]], all: res.data };
  return { tracks: [res.data] };
}

function getPlaying(message) {
  const st = states.get(message.guild.id);
  if (!st?.current) { reply(message, '❌ Nothing is playing.'); return null; }
  return st;
}
function control(message) {
  const st = getPlaying(message);
  if (!st) return null;
  if (message.member.voice.channelId !== st.channelId) { reply(message, '❌ Join my voice channel first.'); return null; }
  return st;
}

// ───────────── commands ─────────────
const cmds = new Map();
const def = (names, fn) => { for (const n of [].concat(names)) cmds.set(n, fn); };

// ───────────── Help Centre ─────────────
// [name, aliases, usage, description]
const HELP = [
  { title: 'MUSIC CMD', cmds: [
    ['play', ['p'], '<song name or link>', 'Play a song, link or playlist'],
    ['playnext', ['pn'], '<song name or link>', 'Add a song to the front of the queue'],
    ['search', ['sr'], '<song name>', 'Pick a song from the top 5 results'],
    ['join', ['j', 'summon'], '', 'Make the bot join your voice channel'],
    ['leave', ['dc', 'disconnect'], '', 'Leave the voice channel'],
    ['247', ['stay', '24/7'], '', 'Toggle 24/7 mode (bot stays in the voice channel)'],
  ] },
  { title: 'CONTROLS CMD', cmds: [
    ['pause', [], '', 'Pause the current song'],
    ['resume', ['r', 'unpause'], '', 'Resume the paused song'],
    ['skip', ['s', 'next'], '', 'Skip to the next song'],
    ['skipto', ['jump'], '<position>', 'Skip to a song in the queue'],
    ['previous', ['prev', 'back'], '', 'Play the previous song'],
    ['stop', [], '', 'Stop playback and clear the queue'],
    ['replay', ['restart'], '', 'Restart the current song'],
    ['seek', [], '<1:30 or seconds>', 'Jump to a time in the song'],
    ['forward', ['ff'], '[seconds]', 'Fast forward (default 10s)'],
    ['rewind', ['rw'], '[seconds]', 'Rewind (default 10s)'],
  ] },
  { title: 'QUEUE CMD', cmds: [
    ['queue', ['q'], '[page]', 'Show the queue'],
    ['np', ['nowplaying', 'current'], '', 'Show the Now Playing card'],
    ['remove', ['rm'], '<position>', 'Remove a song from the queue'],
    ['clear', ['cq'], '', 'Clear the queue'],
    ['shuffle', [], '', 'Shuffle the queue'],
    ['loop', ['repeat'], 'off|track|queue', 'Set loop mode'],
    ['autoplay', ['ap'], '', 'Toggle autoplay (similar songs when queue ends)'],
  ] },
  { title: 'SOUND CMD', cmds: [
    ['volume', ['vol', 'v'], '<0-150>', 'Change the volume'],
    ['filter', ['fx', 'filters'], '<name | none>', 'bass, treble, nightcore, vapor, 8d, karaoke, tremolo, vibrato, soft'],
  ] },
  { title: 'UTILITY CMD', cmds: [
    ['ping', [], '', 'Check bot and Lavalink latency'],
    ['nodes', ['lavalink'], '', 'Show which Lavalink nodes are connected'],
    ['stats', ['info', 'botinfo'], '', 'Bot statistics'],
    ['uptime', [], '', 'How long the bot has been online'],
    ['invite', [], '', 'Get the bot invite link'],
    ['help', ['h', 'commands'], '', 'Open this help centre'],
  ] },
];
const HELP_PAGE_SIZE = 3;

function buildHelp(page, owner) {
  const pages = Math.ceil(HELP.length / HELP_PAGE_SIZE);
  page = ((page % pages) + pages) % pages;
  const sep = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
  const users = client.guilds.cache.reduce((a, g) => a + (g.memberCount || 0), 0);
  const botName = client.user.username;

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${botName} - Help Centre !!`))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `### ${PINK} TYPE - \`MUSIC\`\n### ${PINK} SERVING - \`${users.toLocaleString('en-US')} users\`\n### ${PINK} PREFIX - \`${PREFIX}\``,
    ))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${MAIN_EMOJI} MAIN FEATURES -`));

  HELP.slice(page * HELP_PAGE_SIZE, page * HELP_PAGE_SIZE + HELP_PAGE_SIZE).forEach((cat, idx) => {
    const ci = page * HELP_PAGE_SIZE + idx;
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`help:cmd:${ci}:${owner}`)
        .setPlaceholder(cat.title)
        .addOptions(cat.cmds.map(([name, , , desc]) => ({
          label: `${PREFIX}${name}`,
          description: desc.slice(0, 100),
          value: name,
          emoji: E(PINK),
        }))),
    ));
  });

  container
    .addSeparatorComponents(sep())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`help:go:${page - 1}:${owner}`).setEmoji(NAV.prev).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`help:del:0:${owner}`).setEmoji(NAV.del).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`help:go:${page + 1}:${owner}`).setEmoji(NAV.next).setStyle(ButtonStyle.Secondary),
    ))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${botName} by 𝗪ɪɴᴅꜱ-𝗗ᴇᴠ™`));

  const components = [container];
  if (SUPPORT_URL) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setLabel('𝓲 | Support').setStyle(ButtonStyle.Link).setURL(SUPPORT_URL),
    ));
  }
  return { components, flags: MessageFlags.IsComponentsV2 };
}

async function handleHelp(i) {
  const [, kind, a, owner] = i.customId.split(':');
  try {
    if (kind === 'cmd') {
      await i.deferUpdate();
      const entry = HELP[Number(a)]?.cmds.find((c) => c[0] === i.values[0]);
      if (!entry) return;
      const [name, al, usage, desc] = entry;
      await i.followUp({
        flags: MessageFlags.Ephemeral,
        embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle(`${PREFIX}${name}`).setDescription(
          `${PINK} ${desc}\n${PINK} **Usage:** \`${PREFIX}${name}${usage ? ' ' + usage : ''}\`\n${PINK} **Aliases:** ${al.length ? al.map((x) => `\`${PREFIX}${x}\``).join(', ') : 'none'}`,
        )],
      });
      return;
    }
    if (i.user.id !== owner) {
      return void (await i.reply({ embeds: [embed(`❌ This menu is not yours — use \`${PREFIX}help\` yourself.`)], flags: MessageFlags.Ephemeral }));
    }
    if (kind === 'del') {
      await i.deferUpdate();
      return void (await i.message.delete().catch(() => {}));
    }
    if (kind === 'go') await i.update(buildHelp(Number(a), owner));
  } catch (e) {
    console.error('help interaction error:', e);
  }
}

def(['help', 'h', 'commands'], async (message) => {
  await message.reply({ ...buildHelp(0, message.author.id), allowedMentions: { repliedUser: false } });
});

def(['play', 'p'], async (message, args) => {
  const query = args.join(' ');
  if (!query) return reply(message, `Usage: \`${PREFIX}play <song name or link>\``);
  if (!message.member.voice.channelId) return reply(message, '❌ Join a voice channel first.');
  const r = await resolveQuery(message, query);
  if (r) await addToQueue(message, r.tracks);
});

def(['playnext', 'pn'], async (message, args) => {
  const query = args.join(' ');
  if (!query) return reply(message, `Usage: \`${PREFIX}playnext <song name or link>\``);
  if (!message.member.voice.channelId) return reply(message, '❌ Join a voice channel first.');
  const r = await resolveQuery(message, query);
  if (r) await addToQueue(message, r.tracks, { next: true });
});

def(['search', 'sr'], async (message, args) => {
  const query = args.join(' ');
  if (!query) return reply(message, `Usage: \`${PREFIX}search <song name>\``);
  if (!message.member.voice.channelId) return reply(message, '❌ Join a voice channel first.');
  const node = shoukaku.getIdealNode();
  if (!node) return reply(message, '❌ Lavalink node is not connected right now.');
  const res = await node.rest.resolve(`ytsearch:${query}`);
  if (!res || res.loadType !== 'search' || !res.data.length) return reply(message, '❌ No results found.');
  const tracks = res.data.slice(0, 5);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`search:${message.id}`)
    .setPlaceholder('Select a song to play')
    .addOptions(tracks.map((t, i) => ({
      label: t.info.title.slice(0, 100),
      description: `${t.info.author} | ${fmt(t.info.length)}`.slice(0, 100),
      value: String(i),
    })));
  const msg = await message.reply({
    embeds: [embed(`🔎 Results for **${query}**`)],
    components: [new ActionRowBuilder().addComponents(menu)],
    allowedMentions: { repliedUser: false },
  });
  const col = msg.createMessageComponentCollector({
    componentType: ComponentType.StringSelect, time: 30000, max: 1,
    filter: (i) => i.user.id === message.author.id,
  });
  col.on('collect', async (i) => {
    await i.deferUpdate().catch(() => {});
    msg.delete().catch(() => {});
    await addToQueue(message, [tracks[Number(i.values[0])]]);
  });
  col.on('end', (_c, reason) => { if (reason === 'time') msg.delete().catch(() => {}); });
});

def(['join', 'j', 'summon'], async (message) => {
  const vc = message.member.voice.channelId;
  if (!vc) return reply(message, '❌ Join a voice channel first.');
  const existing = states.get(message.guild.id);
  if (existing && existing.channelId !== vc) return reply(message, '❌ I am already in another voice channel.');
  await ensureState(message.guild, vc, message.channel);
  reply(message, `✅ Joined <#${vc}>`);
});

def(['leave', 'disconnect', 'dc'], async (message) => {
  if (!states.has(message.guild.id)) return reply(message, '❌ I am not in a voice channel.');
  delete data.stay247[message.guild.id];
  saveData();
  cleanup(message.guild.id);
  message.react('👋').catch(() => {});
});

def(['247', '24/7', 'stay'], async (message) => {
  const gid = message.guild.id;
  if (is247(gid)) {
    delete data.stay247[gid];
    saveData();
    return reply(message, '🔴 24/7 mode **OFF** — I will leave when the channel is empty / idle.');
  }
  const vc = states.get(gid)?.channelId || message.member.voice.channelId;
  if (!vc) return reply(message, '❌ Join a voice channel first.');
  data.stay247[gid] = { voice: vc, text: message.channel.id };
  saveData();
  const st = await ensureState(message.guild, vc, message.channel);
  clearTimeout(st.idleTimer);
  reply(message, `🟢 24/7 mode **ON** — I will stay in <#${vc}> and rejoin if disconnected.`);
});

def(['skip', 's', 'next'], async (message) => {
  const st = control(message);
  if (!st) return;
  await skipCurrent(st);
  message.react('⏭️').catch(() => {});
});

def(['skipto', 'jump'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  const n = parseInt(args[0], 10);
  if (isNaN(n) || n < 1 || n > st.queue.length) return reply(message, `Usage: \`${PREFIX}skipto <position in queue>\``);
  st.queue.splice(0, n - 1);
  await skipCurrent(st);
  message.react('⏭️').catch(() => {});
});

def(['previous', 'prev', 'back'], async (message) => {
  const st = control(message);
  if (!st) return;
  await playPrevious(st);
  message.react('⏮️').catch(() => {});
});

def(['stop'], async (message) => {
  if (!states.has(message.guild.id)) return reply(message, '❌ Nothing is playing.');
  await stopPlayback(message.guild.id);
  message.react('⏹️').catch(() => {});
});

def(['pause'], async (message) => {
  const st = control(message);
  if (!st) return;
  await setPaused(st, true);
  message.react('⏸️').catch(() => {});
});

def(['resume', 'r', 'unpause'], async (message) => {
  const st = control(message);
  if (!st) return;
  await setPaused(st, false);
  message.react('▶️').catch(() => {});
});

def(['replay', 'restart'], async (message) => {
  const st = control(message);
  if (!st) return;
  if (!(await seekTo(st, 0))) return reply(message, '❌ This track cannot be seeked.');
  message.react('🔁').catch(() => {});
});

def(['seek'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  const ms = parseTime(args[0]);
  if (ms === null) return reply(message, `Usage: \`${PREFIX}seek 1:30\` or \`${PREFIX}seek 90\``);
  if (!(await seekTo(st, ms))) return reply(message, '❌ This track cannot be seeked.');
  reply(message, `⏩ Seeked to \`${fmt(Math.min(ms, st.current.info.length))}\``);
});

def(['forward', 'ff'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  const sec = parseInt(args[0], 10) || 10;
  if (!(await seekBy(st, sec * 1000))) return reply(message, '❌ This track cannot be seeked.');
  message.react('⏩').catch(() => {});
});

def(['rewind', 'rw'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  const sec = parseInt(args[0], 10) || 10;
  if (!(await seekBy(st, -sec * 1000))) return reply(message, '❌ This track cannot be seeked.');
  message.react('⏪').catch(() => {});
});

def(['queue', 'q'], async (message, args) => {
  const st = states.get(message.guild.id);
  if (!st?.current) return reply(message, 'Queue is empty.');
  const per = 10;
  const pages = Math.max(1, Math.ceil(st.queue.length / per));
  const page = Math.min(Math.max(parseInt(args[0], 10) || 1, 1), pages);
  const start = (page - 1) * per;
  const lines = st.queue.slice(start, start + per).map((t, i) => `**${start + i + 1}.** ${t.info.title} \`${fmt(t.info.length)}\``);
  const e = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🎶 Queue')
    .setDescription(`**Now:** ${st.current.info.title}\n\n${lines.join('\n') || 'No upcoming tracks.'}`)
    .setFooter({ text: `Page ${page}/${pages} | ${st.queue.length} track(s) | Loop: ${st.loop}` });
  message.reply({ embeds: [e], allowedMentions: { repliedUser: false } }).catch(() => {});
});

def(['np', 'nowplaying', 'current'], async (message) => {
  const st = getPlaying(message);
  if (!st) return;
  st.textChannel = message.channel;
  await sendCard(st);
});

def(['remove', 'rm'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  const n = parseInt(args[0], 10);
  if (isNaN(n) || n < 1 || n > st.queue.length) return reply(message, `Usage: \`${PREFIX}remove <position in queue>\``);
  const [t] = st.queue.splice(n - 1, 1);
  reply(message, `🗑️ Removed **${t.info.title}**`);
  refreshCard(st);
});

def(['clear', 'cq'], async (message) => {
  const st = control(message);
  if (!st) return;
  st.queue = [];
  reply(message, '🧹 Queue cleared.');
  refreshCard(st);
});

def(['shuffle'], async (message) => {
  const st = control(message);
  if (!st) return;
  if (st.queue.length < 2) return reply(message, '❌ Not enough tracks to shuffle.');
  shuffleQueue(st.queue);
  message.react('🔀').catch(() => {});
});

def(['loop', 'repeat'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  const mode = (args[0] || '').toLowerCase();
  if (!['off', 'track', 'queue'].includes(mode)) return reply(message, `Usage: \`${PREFIX}loop off|track|queue\``);
  await setLoop(st, mode);
  message.react('🔁').catch(() => {});
});

def(['autoplay', 'ap'], async (message) => {
  const st = control(message);
  if (!st) return;
  st.autoplay = !st.autoplay;
  await refreshCard(st);
  reply(message, `♾️ Autoplay: **${st.autoplay ? 'On' : 'Off'}**`);
});

def(['volume', 'vol', 'v'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  const v = parseInt(args[0], 10);
  if (isNaN(v) || v < 0 || v > 150) return reply(message, `Volume must be 0–150. Current: **${st.volume}%**`);
  await setVolume(st, v);
  message.react('🔊').catch(() => {});
});

def(['filter', 'fx', 'filters'], async (message, args) => {
  const st = control(message);
  if (!st) return;
  let key = (args[0] || '').toLowerCase();
  if (key === 'off' || key === 'reset' || key === 'normal') key = 'none';
  if (key === 'vaporwave') key = 'vapor';
  if (key === '8d' || FILTERS[key]) {
    await applyFilter(st, key);
    return reply(message, `🎛️ Filter: **${FILTERS[key].label}**`);
  }
  reply(message, `Usage: \`${PREFIX}filter <name>\`\nAvailable: ${Object.keys(FILTERS).map((k) => `\`${k}\``).join(', ')}`);
});

def(['nodes', 'lavalink'], async (message) => {
  const lines = [...shoukaku.nodes.values()].map((n) => {
    const st = String(State[n.state] ?? n.state);
    return `${st === 'CONNECTED' ? '✅' : '❌'} **${n.name}** — ${st.toLowerCase()}`;
  });
  reply(message, `🎚️ **Lavalink nodes**\n${lines.join('\n') || 'No nodes configured.'}`);
});

def(['ping'], async (message) => {
  reply(message, `🏓 Pong! ${PINK} Discord: **${Math.round(client.ws.ping)}ms** ${PINK} Lavalink: **${shoukaku.getIdealNode() ? 'connected' : 'offline'}**`);
});

def(['uptime'], async (message) => reply(message, `⏱️ Uptime: **${fmtUptime(process.uptime())}**`));

def(['stats', 'info', 'botinfo'], async (message) => {
  const playing = [...states.values()].filter((s) => s.current).length;
  const e = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${client.user.username} — Stats`)
    .addFields(
      { name: 'Servers', value: String(client.guilds.cache.size), inline: true },
      { name: 'Players', value: `${playing} playing / ${states.size} connected`, inline: true },
      { name: 'Uptime', value: fmtUptime(process.uptime()), inline: true },
      { name: 'Ping', value: `${Math.round(client.ws.ping)}ms`, inline: true },
      { name: 'Memory', value: `${(process.memoryUsage().rss / 1048576).toFixed(0)} MB`, inline: true },
      { name: 'Lavalink', value: shoukaku.getIdealNode() ? 'Connected' : 'Offline', inline: true },
    );
  message.reply({ embeds: [e], allowedMentions: { repliedUser: false } }).catch(() => {});
});

def(['invite'], async (message) => {
  const url = `https://discord.com/oauth2/authorize?client_id=${client.user.id}&permissions=3525696&scope=bot`;
  reply(message, `🔗 [Invite me to your server](${url})`);
});

// ───────────── message handler ─────────────
client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.guild) return;
  const content = message.content.trim();
  if (new RegExp(`^<@!?${client.user?.id}>$`).test(content)) {
    return reply(message, `👋 My prefix is \`${PREFIX}\` — try \`${PREFIX}help\``);
  }
  if (!content.startsWith(PREFIX)) return;
  const args = content.slice(PREFIX.length).trim().split(/\s+/);
  const name = (args.shift() || '').toLowerCase();
  const cmd = cmds.get(name);
  if (!cmd) return;
  try {
    await cmd(message, args);
  } catch (err) {
    console.error(`Command "${name}" failed:`, err);
    reply(message, `❌ Something went wrong: \`${String(err.message || err).slice(0, 150)}\``);
  }
});

// leave when everybody left (not in 24/7 mode)
client.on('voiceStateUpdate', (oldState) => {
  const gid = oldState.guild.id;
  const st = states.get(gid);
  if (!st || is247(gid)) return;
  const ch = oldState.guild.channels.cache.get(st.channelId);
  if (ch && ch.members.filter((m) => !m.user.bot).size === 0) cleanup(gid);
});

client.once('clientReady', () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  client.user.setPresence({
    activities: [{ name: STATUS_TEXT, type: ActivityType.Listening }],
    status: 'online',
  });
  clientReady = true;
  tryRestore();
});

client.on('error', (e) => console.error('Client error:', e.message));
process.on('unhandledRejection', (e) => console.error('Unhandled:', e));

if (!process.env.TOKEN) {
  console.error('❌ TOKEN is missing! Add it in Render → Environment (or .env).');
} else {
  client.login(process.env.TOKEN).catch((e) => {
    console.error('❌ Login failed:', e.message);
    if (/disallowed intents/i.test(e.message)) {
      console.error('→ Discord Developer Portal → Bot → turn ON "Message Content Intent", Save, then redeploy.');
    }
  });
}
