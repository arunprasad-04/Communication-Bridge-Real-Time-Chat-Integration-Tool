require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const Database = require('better-sqlite3');
const cors = require('cors');
const { Client, GatewayIntentBits } = require('discord.js');


const app = express();
app.use(cors());
app.use(bodyParser.json());

const db = new Database('./bridge.db');
const SECRET = process.env.SECRET_TOKEN || 'secret';

// Initialize DB table if not exists
db.exec(`
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  sender TEXT,
  text TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`);

// Helper to insert message
const insertMessage = db.prepare(
  `INSERT INTO messages (platform, sender, text) VALUES (@platform, @sender, @text)`
);

/// ---------------------------
//  DISCORD FORWARDING SETUP
// ---------------------------
const axios = require("axios");
const DISCORD_WEBHOOK = process.env.DISCORD_WEBHOOK;

// ---------------------------
//  CLIQ OUTGOING ENDPOINT
// ---------------------------
app.post("/cliq/outgoing", async (req, res) => {
    try {
        console.log("Incoming Cliq Payload:", req.body);

        const text = req.body.text || req.body.message || "";
        const sender = req.body.user?.name || "Cliq User";

        if (!text.trim()) {
            return res.json({ ok: false, message: "No text received" });
        }

        // Forward to Discord
        if (DISCORD_WEBHOOK) {
            await axios.post(DISCORD_WEBHOOK, {
                content: `**${sender}:** ${text}`
            });
        }

        return res.json({ ok: true });

    } catch (err) {
        console.error("Error in /cliq/outgoing:", err);
        return res.status(500).json({
            error: "internal error",
            details: err.message
        });
    }
});


// Endpoint: receives messages from Discord or Teams
app.post('/external/incoming', (req, res) => {
  const token = req.body.token;
  if (token !== SECRET) return res.status(401).json({ error: 'unauthorized' });

  const { platform, sender, text } = req.body;
  if (!platform || !text) return res.status(400).json({ error: 'platform and text required' });

  insertMessage.run({ platform, sender: sender || `${platform}-user`, text });
  return res.json({ ok: true });
});

// Endpoint: widget polls this to get latest messages
app.get('/messages', (req, res) => {
  // optional: accept ?since_id=NN to return only newer messages
  const sinceId = parseInt(req.query.since_id || '0', 10);
  const rows = db.prepare(
    `SELECT id, platform, sender, text, created_at FROM messages WHERE id > ? ORDER BY created_at ASC LIMIT 500`
  ).all(sinceId);
  res.json(rows);
});

// simple health
app.get('/', (req, res) => res.send('BridgeMVP server running'));

const PORT = process.env.PORT || 3000;
// =====================
// DISCORD BOT LISTENER
// =====================
// -------------------- DISCORD BOT LISTENER --------------------
const discordToken = process.env.DISCORD_BOT_TOKEN;

const discordClient = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

discordClient.on("ready", () => {
  console.log(`Discord bot logged in as ${discordClient.user.tag}`);
});

// Listen for any Discord message
discordClient.on("messageCreate", async (message) => {
  if (message.author.bot) return; // ignore bot messages

  const payload = {
    token: process.env.SECRET_TOKEN,
    platform: "discord",
    sender: message.author.username,
    text: message.content
  };

  try {
    await axios.post(process.env.PUBLIC_URL + "/external/incoming", payload);
    console.log("Forwarded message from Discord:", message.content);
  } catch (err) {
    console.error("Error forwarding Discord msg:", err.message);
  }
});

discordClient.login(discordToken);


app.listen(PORT, () => console.log(`Server listening on ${PORT}`));
