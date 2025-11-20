
// backend/server.js
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const DATA_FILE = path.join(__dirname, 'purchases.json');
if(!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify([]));

const ADMIN_USERS = (process.env.ADMIN_USERS || '2ksouza,capitaolka').split(',');
const ADMIN_PASS = process.env.ADMIN_PASS || 'LKAADMIM';
const PIX_KEY = process.env.PIX_KEY || '6d11a94a-14cc-482f-a3c6-d784c7fa6eed';

function readPurchases(){ return JSON.parse(fs.readFileSync(DATA_FILE)); }
function writePurchases(arr){ fs.writeFileSync(DATA_FILE, JSON.stringify(arr, null, 2)); }
function generateId(){ return 'p_' + Date.now() + '_' + Math.floor(Math.random()*9000+1000); }

function tlv(id, value){ const len = String(value.length).padStart(2,'0'); return id + len + value; }

function crc16(buf){
  let crc = 0xFFFF;
  for(let i=0;i<buf.length;i++){
    crc ^= buf.charCodeAt(i) << 8;
    for(let j=0;j<8;j++){
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xFFFF;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4,'0');
}

function buildPixPayload(pixKey, amount, merchantName, merchantCity, txid, info){
  let payload = '';
  payload += tlv('00','01');
  const merchantAccountInfo = tlv('00','br.gov.bcb.pix') + tlv('01', pixKey);
  payload += tlv('26', merchantAccountInfo);
  payload += tlv('52','0000');
  payload += tlv('53','986');
  payload += tlv('54', String(Number(amount).toFixed(2)));
  payload += tlv('58','BR');
  payload += tlv('59', merchantName.substring(0,25));
  payload += tlv('60', merchantCity.substring(0,15));
  if(info) payload += tlv('62', tlv('05', info.substring(0,99)));
  const withoutCRC = payload + '6304';
  const crc = crc16(withoutCRC);
  const finalPayload = withoutCRC + crc;
  return finalPayload;
}

app.post('/api/create_charge', async (req, res) => {
  try{
    const { buyer, itemId, itemTitle, amount, seller } = req.body;
    if(!buyer || !itemTitle || !amount) return res.status(400).json({ error: 'missing_fields' });
    const id = generateId();
    const purchase = { id, buyer, itemId, itemTitle, amount: Number(amount), seller, status: 'pending', createdAt: new Date().toISOString() };
    const purchases = readPurchases();
    purchases.push(purchase);
    writePurchases(purchases);

    const pix_payload = buildPixPayload(PIX_KEY, Number(amount).toFixed(2), 'LKA Store', 'SAO PAULO', id, itemTitle + ' | ' + buyer);
    const qrcodeData = await qrcode.toDataURL(pix_payload);
    return res.json({ ok:true, id, amount: Number(amount), pix_payload, qrcode: qrcodeData, itemTitle });
  }catch(err){ console.error(err); res.status(500).json({ error: 'server_error' }); }
});

app.post('/api/confirm_manual', (req, res) => {
  try{
    const { purchaseId } = req.body;
    if(!purchaseId) return res.status(400).json({ error: 'missing_purchaseId' });
    const purchases = readPurchases();
    const idx = purchases.findIndex(p=>p.id === purchaseId);
    if(idx === -1) return res.status(404).json({ error: 'not_found' });
    purchases[idx].status = 'paid';
    purchases[idx].paidAt = new Date().toISOString();
    writePurchases(purchases);
    return res.json({ ok:true, id: purchaseId });
  }catch(err){ console.error(err); res.status(500).json({ error: 'server_error' }); }
});

app.get('/api/sales', (req, res) => {
  const user = req.header('x-admin-user');
  const pass = req.header('x-admin-pass');
  if(!user || !pass) return res.status(403).json({ error: 'auth_required' });
  if(!ADMIN_USERS.includes(user) || pass !== ADMIN_PASS) return res.status(403).json({ error: 'forbidden' });
  const purchases = readPurchases();
  return res.json(purchases);
});

app.get('/api/balance', (req, res) => {
  const user = req.header('x-admin-user');
  const pass = req.header('x-admin-pass');
  if(!user || !pass) return res.status(403).json({ error: 'auth_required' });
  if(!ADMIN_USERS.includes(user) || pass !== ADMIN_PASS) return res.status(403).json({ error: 'forbidden' });
  const purchases = readPurchases();
  const balance = purchases.filter(p=>p.status === 'paid').reduce((s,p)=>s + Number(p.amount||0), 0);
  res.json({ balance });
});

app.post('/api/webhook', (req, res) => {
  try{
    const { purchaseId, status } = req.body;
    if(!purchaseId) return res.status(400).json({ error: 'missing_purchaseId' });
    const purchases = readPurchases();
    const idx = purchases.findIndex(p=>p.id === purchaseId);
    if(idx === -1) return res.status(404).json({ error: 'not_found' });
    purchases[idx].status = status;
    purchases[idx].updatedAt = new Date().toISOString();
    writePurchases(purchases);
    return res.json({ ok:true });
  }catch(err){ console.error(err); res.status(500).json({ error: 'server_error' }); }
});

app.get('/api/my_purchases', (req, res) => {
  const buyer = req.query.buyer;
  if(!buyer) return res.status(400).json({ error: 'missing_buyer' });
  const purchases = readPurchases();
  return res.json(purchases.filter(p=>p.buyer === buyer));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=>console.log('LKA Store backend running on', PORT));
