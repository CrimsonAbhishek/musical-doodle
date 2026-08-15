import express from 'express';
import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from workspace root
app.use(express.static(__dirname));

// In-memory token store for Development Mode
let currentAuthSession = {
  accessToken: process.env.SPOTIFY_ACCESS_TOKEN || null,
  refreshToken: process.env.SPOTIFY_REFRESH_TOKEN || null,
  expiresAt: 0,
  tokenType: 'Bearer'
};

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || '';
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET || '';
const REDIRECT_URI = process.env.SPOTIFY_REDIRECT_URI || 'http://localhost:4173/api/auth/callback';

/**
 * 1. GET /api/auth/login
 * Redirects to Spotify OAuth Authorization URL with required scopes
 */
app.get('/api/auth/login', (req, res) => {
  if (!CLIENT_ID) {
    return res.redirect('/#spotify-config-needed');
  }

  const scopes = [
    'streaming',
    'user-read-email',
    'user-read-private',
    'user-read-playback-state',
    'user-modify-playback-state',
    'user-read-currently-playing',
    'playlist-read-private',
    'playlist-read-collaborative'
  ].join(' ');

  const authUrl = `https://accounts.spotify.com/authorize?response_type=code&client_id=${encodeURIComponent(CLIENT_ID)}&scope=${encodeURIComponent(scopes)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&show_dialog=true`;
  res.redirect(authUrl);
});

/**
 * 2. GET /api/auth/callback
 * Exchanges authorization code for tokens securely on backend (CLIENT_SECRET never exposed)
 */
app.get('/api/auth/callback', (req, res) => {
  const code = req.query.code;
  const error = req.query.error;

  if (error || !code) {
    return res.redirect(`/#spotify-auth-error=${encodeURIComponent(error || 'missing_code')}`);
  }

  const bodyData = new URLSearchParams({
    grant_type: 'authorization_code',
    code: String(code),
    redirect_uri: REDIRECT_URI
  }).toString();

  const authHeader = 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');

  const request = https.request('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Authorization': authHeader,
      'Content-Length': Buffer.byteLength(bodyData)
    }
  }, (response) => {
    let raw = '';
    response.on('data', chunk => raw += chunk);
    response.on('end', () => {
      try {
        const tokenData = JSON.parse(raw);
        if (tokenData.access_token) {
          currentAuthSession.accessToken = tokenData.access_token;
          if (tokenData.refresh_token) {
            currentAuthSession.refreshToken = tokenData.refresh_token;
          }
          currentAuthSession.expiresAt = Date.now() + (tokenData.expires_in * 1000);
          res.redirect('/#spotify-connected=true');
        } else {
          res.redirect(`/#spotify-token-error=${encodeURIComponent(tokenData.error_description || 'failed')}`);
        }
      } catch (err) {
        res.redirect('/#spotify-token-error=parse_failed');
      }
    });
  });

  request.on('error', (err) => {
    res.redirect(`/#spotify-network-error=${encodeURIComponent(err.message)}`);
  });

  request.write(bodyData);
  request.end();
});

/**
 * 3. GET /api/auth/token
 * Provides valid access token to frontend SDK
 */
app.get('/api/auth/token', (req, res) => {
  const isExpired = Date.now() >= currentAuthSession.expiresAt;
  res.json({
    hasToken: !!currentAuthSession.accessToken && !isExpired,
    accessToken: !isExpired ? currentAuthSession.accessToken : null,
    expiresAt: currentAuthSession.expiresAt,
    isConfigured: !!CLIENT_ID
  });
});

/**
 * 4. POST /api/auth/token
 * Allows direct token setting for local testing or manual developer token entry
 */
app.post('/api/auth/token', (req, res) => {
  const { accessToken } = req.body;
  if (accessToken) {
    currentAuthSession.accessToken = String(accessToken).trim();
    currentAuthSession.expiresAt = Date.now() + 3600 * 1000;
    return res.json({ success: true });
  }
  res.status(400).json({ error: 'Missing accessToken' });
});

/**
 * 5. POST /api/auth/logout
 */
app.post('/api/auth/logout', (req, res) => {
  currentAuthSession = {
    accessToken: null,
    refreshToken: null,
    expiresAt: 0,
    tokenType: 'Bearer'
  };
  res.json({ success: true });
});

// Fallback to index.html for client routing
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

const PORT = process.env.PORT || 4173;
server.listen(PORT, () => {
  console.log(`Time Capsule Server running on http://localhost:${PORT}`);
});
