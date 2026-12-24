const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { MongoClient } = require("mongodb");

const PORT = process.env.PORT || 3000;
const KLASOR = __dirname;
const DB_DOSYASI = path.join(KLASOR, "veritabani.json");
const ADMIN_ANAHTARI = process.env.ADMIN_KEY;
const MONGODB_URI = process.env.MONGODB_URI;

const GUNCEL_FIYAT = 13;
const FIYAT_SURUMU = "fiyat_13_v2";
const IKI_SAAT_MS = 2 * 60 * 60 * 1000;
const HIZLI_GUN_BEDELI = 5000;

let mongoKoleksiyon = null;
let onbellekDb = null;

function varsayilanVeritabani() {
  return {
    kullanicilar: {},
    pazar: [],
    islemLoglari: []
  };
}

function veritabaniNormalize(veri) {
  return {
    kullanicilar: veri && veri.kullanicilar && typeof veri.kullanicilar === "object" ? veri.kullanicilar : {},
    pazar: veri && Array.isArray(veri.pazar) ? veri.pazar : [],
    islemLoglari: veri && Array.isArray(veri.islemLoglari) ? veri.islemLoglari : []
  };
}

function yerelVeritabaniOku() {
  try {
    if (!fs.existsSync(DB_DOSYASI)) {
      const ilk = varsayilanVeritabani();
      fs.writeFileSync(DB_DOSYASI, JSON.stringify(ilk, null, 2), "utf8");
      return ilk;
    }
    const ham = fs.readFileSync(DB_DOSYASI, "utf8");
    return veritabaniNormalize(JSON.parse(ham));
  } catch (e) {
    return varsayilanVeritabani();
  }
}

function yerelVeritabaniYaz(db) {
  fs.writeFileSync(DB_DOSYASI, JSON.stringify(db, null, 2), "utf8");
}

async function mongoBaglan() {
  if (!MONGODB_URI) return null;
  if (mongoKoleksiyon) return mongoKoleksiyon;

  const client = new MongoClient(MONGODB_URI, {
    tls: true,
    tlsAllowInvalidCertificates: false,
    serverSelectionTimeoutMS: 10000
  });
  await client.connect();
  const db = client.db("oyun_sunucu");
  mongoKoleksiyon = db.collection("oyun_verileri");
  console.log("MongoDB Atlas baglantisi basarili.");

  const mevcut = await mongoKoleksiyon.findOne({ _id: "ana_veritabani" });
  if (!mevcut) {
    const baslangic = fs.existsSync(DB_DOSYASI) ? yerelVeritabaniOku() : varsayilanVeritabani();
    await mongoKoleksiyon.insertOne({
      _id: "ana_veritabani",
      ...baslangic
    });
  }
  return mongoKoleksiyon;
}

async function veritabaniOku() {
  if (MONGODB_URI) {
    const col = await mongoBaglan();
    const belge = await col.findOne({ _id: "ana_veritabani" });
    const veri = veritabaniNormalize(belge);
    onbellekDb = veri;
    return veri;
  }
  const veri = yerelVeritabaniOku();
  onbellekDb = veri;
  return veri;
}

async function veritabaniYaz(db) {
  const temiz = veritabaniNormalize(db);
  onbellekDb = temiz;
  if (MONGODB_URI) {
    const col = await mongoBaglan();
    await col.updateOne(
      { _id: "ana_veritabani" },
      {
        $set: {
          kullanicilar: temiz.kullanicilar,
          pazar: temiz.pazar,
          islemLoglari: temiz.islemLoglari
        }
      },
      { upsert: true }
    );
    return;
  }
  yerelVeritabaniYaz(temiz);
}

function sifreHashle(sifre) {
  return crypto.createHash("sha256").update(String(sifre)).digest("hex");
}

function kullaniciAdiTemizle(hamAd) {
  return String(hamAd || "").trim().toLowerCase();
}

function kullaniciAdiGecerliMi(ad) {
  return /^[a-z0-9_çğıöşü]{3,16}$/i.test(ad);
}

function telefonNormalizeEt(hamTelefon) {
  const rakamlar = String(hamTelefon || "").replace(/\D/g, "");
  if (rakamlar.startsWith("90") && rakamlar.length === 12) {
    return rakamlar.slice(2);
  }
  if (rakamlar.startsWith("0") && rakamlar.length === 11) {
    return rakamlar.slice(1);
  }
  return rakamlar;
}

function istemciIpAl(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "bilinmiyor";
}

function varsayilanOyuncuDurumu() {
  return {
    gun: 1,
    altin: 1000,
    banka: 0,
    stok: 0,
    fiyat: GUNCEL_FIYAT,
    toplamVergi: 0,
    vergiBorcu: 0,
    sonGunBitisZamani: 0,
    fiyatSurumu: FIYAT_SURUMU
  };
}

function guvenliSayiSunucu(deger, varsayilan, minDeger = 0) {
  const sayi = Number(deger);
  if (!Number.isFinite(sayi)) return varsayilan;
  return Math.max(minDeger, Math.floor(sayi));
}

function durumNormalizeSunucu(hamDurum, mevcutDurum) {
  const taban = {
    ...varsayilanOyuncuDurumu(),
    ...(mevcutDurum && typeof mevcutDurum === "object" ? mevcutDurum : {})
  };
  if (!hamDurum || typeof hamDurum !== "object") {
    return taban;
  }
  return {
    gun: guvenliSayiSunucu(hamDurum.gun, taban.gun, 1),
    altin: guvenliSayiSunucu(hamDurum.altin, taban.altin, 0),
    banka: guvenliSayiSunucu(hamDurum.banka, taban.banka, 0),
    stok: guvenliSayiSunucu(hamDurum.stok