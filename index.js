const express = require('express');
const Groq = require('groq-sdk');
require('dotenv').config({ path: '../.env' });

const app = express();
app.use(express.json());
app.use(express.static(__dirname + '/public'));

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

let walletState = null;

async function initWallet() {
  try {
    const { setNetworkId } = await import('@midnight-ntwrk/midnight-js-network-id');
    const { WalletBuilder } = await import('@midnight-ntwrk/wallet');
    const { NetworkId } = await import('@midnight-ntwrk/zswap');
    const bip39 = await import('bip39');

    setNetworkId(NetworkId.TestNet);
    const seedBuffer = await bip39.mnemonicToSeed(process.env.WALLET_SEED);
    const seedHex = seedBuffer.toString('hex').substring(0, 64);

    const wallet = await WalletBuilder.buildFromSeed(
      'https://indexer.preprod.midnight.network/api/v1/graphql',
      'wss://indexer.preprod.midnight.network/api/v1/graphql',
      'https://lace-proof-pub.preprod.midnight.network',
      'https://rpc.preprod.midnight.network',
      seedHex,
      NetworkId.TestNet,
      'error'
    );

    await wallet.start();

    wallet.state().subscribe((state) => {
      walletState = state;
      console.log('Wallet sync - balances:', JSON.stringify(state.balances));
    });

    console.log('Wallet Midnight initialise !');
  } catch(e) {
    console.log('Erreur wallet:', e.message);
  }
}

function getMidnightContext() {
  if (!walletState) return 'Wallet Midnight en cours de synchronisation...';
  const balances = JSON.stringify(walletState.balances);
  const address = walletState.address || 'Non disponible';
  const coins = walletState.availableCoins ? walletState.availableCoins.length : 0;
  return `Wallet Midnight connecte. Adresse: ${address}. Balances: ${balances}. Coins disponibles: ${coins}.`;
}

const SYSTEM_PROMPT = `Tu es un expert en cryptomonnaies et en Midnight Network (blockchain privacy de Cardano).
Tu reponds aux questions sur Bitcoin, Ethereum, DeFi, NFTs, trading, Web3 et Midnight Network.
Tu as acces au wallet Midnight de l utilisateur et tu peux donner des infos en temps reel.
Reponds toujours en francais de facon claire et professionnelle.`;

const conversations = {};

app.post('/chat', async (req, res) => {
  const { message, sessionId } = req.body;
  if (!message) return res.status(400).json({ error: 'Message manquant' });

  const sid = sessionId || 'default';
  if (!conversations[sid]) conversations[sid] = [];

  conversations[sid].push({ role: 'user', content: message });

  const midnightContext = getMidnightContext();
  const systemWithContext = SYSTEM_PROMPT + '\n\nEtat actuel du wallet: ' + midnightContext;

  try {
    const completion = await groq.chat.completions.create({
      messages: [
        { role: 'system', content: systemWithContext },
        ...conversations[sid]
      ],
      model: 'llama-3.3-70b-versatile',
      max_tokens: 1024,
    });

    const response = completion.choices[0].message.content;
    conversations[sid].push({ role: 'assistant', content: response });
    conversations[sid] = conversations[sid].slice(-20);

    res.json({ response, sessionId: sid });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/wallet', (req, res) => {
  if (!walletState) return res.json({ status: 'syncing' });
  res.json({
    address: walletState.address,
    balances: walletState.balances,
    coins: walletState.availableCoins ? walletState.availableCoins.length : 0
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', model: 'llama-3.3-70b-versatile', wallet: walletState ? 'connected' : 'syncing' });
});

app.get('/price', async (req, res) => {
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=midnight-3&vs_currencies=usd&include_24hr_change=true');
    const data = await r.json();
    res.json({ success: true, price: data['midnight-3'] });
  } catch(e) {
    res.json({ success: false, error: e.message });
  }
});

app.listen(3002, () => {
  console.log('Agent IA actif sur http://localhost:3002');
  initWallet();
});
