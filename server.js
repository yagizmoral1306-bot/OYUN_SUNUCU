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
    kullanicilar: {}, // kullaniciAdi -> { sifreHash, telefon, ipListesi, engelli, durum }
    pazar: [],       // { id, satici, adet, birimFiyat, olusturmaZamani }
    islemLoglari: [] // { zaman, ip, kullanici, aksiyon }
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

  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db("oyun_sunucu");
  mongoKoleksiyon = db.collection("oyun_verileri");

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

function logEkle(db, ip, kullanici, aksiyon) {
  db.islemLoglari.unshift({
    zaman: new Date().toISOString(),
    ip,
    kullanici: kullanici || "-",
    aksiyon
  });
  if (db.islemLoglari.length > 200) {
    db.islemLoglari.length = 200;
  }
}

function jsonYanit(res, durumKodu, veri) {
  res.writeHead(durumKodu, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-admin-key"
  });
  res.end(JSON.stringify(veri));
}

function govdeOku(req) {
  return new Promise((resolve, reject) => {
    let ham = "";
    req.on("data", (parca) => {
      ham += parca;
      if (ham.length > 1e6) {
        reject(new Error("İstek boyutu çok büyük"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!ham) return resolve({});
      try {
        resolve(JSON.parse(ham));
      } catch (e) {
        reject(new Error("Geçersiz JSON"));
      }
    });
    req.on("error", reject);
  });
}

function vergiHesapla(birimFiyat) {
  const vergi = Math.floor(birimFiyat * 0.10);
  const net = birimFiyat - vergi;
  return { vergi, net };
}

const sunucu = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, x-admin-key"
    });
    return res.end();
  }

  const ip = istemciIpAl(req);
  const urlParca = new URL(req.url, `http://localhost:${PORT}`);
  const yol = urlParca.pathname;

  // Ana sayfa isteğinde index.html varsa onu sun
  if (req.method === "GET" && yol === "/") {
    const indexYolu = path.join(KLASOR, "index.html");
    if (fs.existsSync(indexYolu)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return fs.createReadStream(indexYolu).pipe(res);
    }
    return jsonYanit(res, 200, {
      durum: "calisiyor",
      mesaj: "Oyun sunucusu aktif! index.html eklendiginde oyun arayuzu burada acilir."
    });
  }

  // Sunucu sağlık ve ortak pazar listesi
  if (req.method === "GET" && yol === "/api/durum") {
    try {
      const db = await veritabaniOku();
      return jsonYanit(res, 200, {
        durum: "calisiyor",
        ip,
        pazar: db.pazar
      });
    } catch (e) {
      return jsonYanit(res, 500, { hata: "Veritabanı okunamadı: " + e.message });
    }
  }

  // Kayıt ol: kullaniciAdi, sifre, telefon
  if (req.method === "POST" && yol === "/api/kayit") {
    try {
      const { kullaniciAdi, sifre, telefon } = await govdeOku(req);
      const ad = String(kullaniciAdi || "").trim();
      const tel = String(telefon || "").trim();
      const sifreStr = String(sifre || "");

      if (ad.length < 3 || sifreStr.length < 4 || tel.length < 7) {
        return jsonYanit(res, 400, {
          hata: "Kullanıcı adı (en az 3), şifre (en az 4) ve telefon numarası zorunludur."
        });
      }

      const db = await veritabaniOku();
      if (db.kullanicilar[ad]) {
        return jsonYanit(res, 409, { hata: "Bu kullanıcı adı zaten kayıtlı." });
      }

      db.kullanicilar[ad] = {
        sifreHash: sifreHashle(sifreStr),
        telefon: tel,
        ipListesi: [ip],
        engelli: false,
        durum: varsayilanOyuncuDurumu()
      };
      logEkle(db, ip, ad, `Kayıt oldu (Tel: ${tel})`);
      await veritabaniYaz(db);

      return jsonYanit(res, 201, {
        mesaj: "Kayıt başarılı.",
        kullaniciAdi: ad,
        durum: db.kullanicilar[ad].durum
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  // Giriş yap: kullaniciAdi, sifre
  if (req.method === "POST" && yol === "/api/giris") {
    try {
      const { kullaniciAdi, sifre } = await govdeOku(req);
      const ad = String(kullaniciAdi || "").trim();
      const sifreStr = String(sifre || "");
      const db = await veritabaniOku();
      const hesap = db.kullanicilar[ad];

      if (!hesap || hesap.sifreHash !== sifreHashle(sifreStr)) {
        return jsonYanit(res, 401, { hata: "Kullanıcı adı veya şifre hatalı." });
      }
      if (hesap.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız yönetici tarafından engellendi." });
      }

      if (!hesap.ipListesi.includes(ip)) {
        hesap.ipListesi.push(ip);
      }
      logEkle(db, ip, ad, "Giriş yaptı");
      await veritabaniYaz(db);

      return jsonYanit(res, 200, {
        mesaj: "Giriş başarılı.",
        kullaniciAdi: ad,
        durum: hesap.durum,
        pazar: db.pazar
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  // Oyuncu durumunu sunucuya kaydet (senkronize et)
  if (req.method === "POST" && yol === "/api