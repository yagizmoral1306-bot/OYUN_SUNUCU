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
    stok: guvenliSayiSunucu(hamDurum.stok, taban.stok, 0),
    fiyat: guvenliSayiSunucu(hamDurum.fiyat, taban.fiyat || GUNCEL_FIYAT, 1),
    toplamVergi: guvenliSayiSunucu(hamDurum.toplamVergi, taban.toplamVergi, 0),
    vergiBorcu: guvenliSayiSunucu(hamDurum.vergiBorcu, taban.vergiBorcu, 0),
    sonGunBitisZamani: guvenliSayiSunucu(hamDurum.sonGunBitisZamani, taban.sonGunBitisZamani, 0),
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

function adminYetkiliMi(req, govde, sorguAnahtar) {
  const baslikAnahtar = req.headers["x-admin-key"];
  const govdeAnahtar = govde && govde.adminAnahtari;
  const gelen = String(baslikAnahtar || govdeAnahtar || sorguAnahtar || "");
  return Boolean(ADMIN_ANAHTARI) && gelen === String(ADMIN_ANAHTARI);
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

  if (req.method === "GET" && yol === "/") {
    const indexYolu = path.join(KLASOR, "index.html");
    if (fs.existsSync(indexYolu)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return fs.createReadStream(indexYolu).pipe(res);
    }
    return jsonYanit(res, 200, {
      durum: "calisiyor",
      mesaj: "Oyun sunucusu aktif!"
    });
  }

  if (req.method === "GET" && yol === "/panel-yagiz") {
    const adminYolu = path.join(KLASOR, "admin.html");
    if (fs.existsSync(adminYolu)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return fs.createReadStream(adminYolu).pipe(res);
    }
    return jsonYanit(res, 404, { hata: "admin.html bulunamadı." });
  }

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

  if (req.method === "POST" && yol === "/api/kayit") {
    try {
      const { kullaniciAdi, sifre, telefon, durum } = await govdeOku(req);
      const ad = kullaniciAdiTemizle(kullaniciAdi);
      const tel = telefonNormalizeEt(telefon);
      const sifreStr = String(sifre || "");

      if (!kullaniciAdiGecerliMi(ad)) {
        return jsonYanit(res, 400, {
          hata: "Kullanıcı adı 3-16 karakter olmalı ve yalnızca harf, rakam veya alt çizgi içermelidir."
        });
      }
      if (sifreStr.length < 4 || tel.length < 10) {
        return jsonYanit(res, 400, {
          hata: "Şifre (en az 4 karakter) ve geçerli bir telefon numarası zorunludur."
        });
      }

      const db = await veritabaniOku();
      if (db.kullanicilar[ad]) {
        return jsonYanit(res, 409, { hata: "Bu kullanıcı adı zaten kayıtlı." });
      }

      const baslangicDurumu = durumNormalizeSunucu(durum, varsayilanOyuncuDurumu());

      db.kullanicilar[ad] = {
        sifreHash: sifreHashle(sifreStr),
        telefon: tel,
        ipListesi: [ip],
        engelli: false,
        durum: baslangicDurumu
      };
      logEkle(db, ip, ad, `Kayıt oldu (Tel: ${tel}, Gün: ${baslangicDurumu.gun}, Altın: ${baslangicDurumu.altin})`);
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

  if (req.method === "POST" && yol === "/api/giris") {
    try {
      const { kullaniciAdi, sifre } = await govdeOku(req);
      const ad = kullaniciAdiTemizle(kullaniciAdi);
      const sifreStr = String(sifre || "");
      const db = await veritabaniOku();
      const hesap = db.kullanicilar[ad];

      if (!hesap || hesap.sifreHash !== sifreHashle(sifreStr)) {
        return jsonYanit(res, 401, { hata: "Kullanıcı adı veya şifre hatalı." });
      }
      if (hesap.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız yönetici tarafından engellendi." });
      }

      if (!Array.isArray(hesap.ipListesi)) {
        hesap.ipListesi = [];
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

  if (req.method === "POST" && yol === "/api/sifre-sifirla") {
    try {
      const { kullaniciAdi, telefon, yeniSifre } = await govdeOku(req);
      const ad = kullaniciAdiTemizle(kullaniciAdi);
      const tel = telefonNormalizeEt(telefon);
      const sifreStr = String(yeniSifre || "");

      if (!kullaniciAdiGecerliMi(ad) || tel.length < 10 || sifreStr.length < 4) {
        return jsonYanit(res, 400, {
          hata: "Kullanıcı adı, kayıtlı telefon numarası ve en az 4 karakterlik yeni şifre girin."
        });
      }

      const db = await veritabaniOku();
      const hesap = db.kullanicilar[ad];
      if (!hesap || telefonNormalizeEt(hesap.telefon) !== tel) {
        return jsonYanit(res, 404, { hata: "Kullanıcı adı veya telefon numarası eşleşmedi." });
      }
      if (hesap.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız yönetici tarafından engellendi." });
      }

      hesap.sifreHash = sifreHashle(sifreStr);
      logEkle(db, ip, ad, "Şifremi unuttum ile şifresini yeniledi");
      await veritabaniYaz(db);

      return jsonYanit(res, 200, {
        mesaj: "Şifreniz yenilendi. Şimdi yeni şifrenizle giriş yapabilirsiniz."
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  if (req.method === "POST" && yol === "/api/senkronize") {
    try {
      const { kullaniciAdi, sifre, durum } = await govdeOku(req);
      const ad = kullaniciAdiTemizle(kullaniciAdi);
      const db = await veritabaniOku();
      const hesap = db.kullanicilar[ad];

      if (!hesap || hesap.sifreHash !== sifreHashle(String(sifre || ""))) {
        return jsonYanit(res, 401, { hata: "Yetkisiz işlem." });
      }
      if (hesap.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız engellendi." });
      }

      hesap.durum = durumNormalizeSunucu(durum, hesap.durum);
      await veritabaniYaz(db);

      return jsonYanit(res, 200, {
        mesaj: "Senkronize edildi.",
        durum: hesap.durum,
        pazar: db.pazar
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  if (req.method === "POST" && yol === "/api/pazar/ilan") {
    try {
      const { kullaniciAdi, sifre, adet, birimFiyat } = await govdeOku(req);
      const ad = kullaniciAdiTemizle(kullaniciAdi);
      const miktar = Math.floor(Number(adet));
      const fiyat = Math.floor(Number(birimFiyat));

      if (!Number.isFinite(miktar) || miktar <= 0 || !Number.isFinite(fiyat) || fiyat <= 0) {
        return jsonYanit(res, 400, { hata: "Geçerli adet ve birim fiyat girin." });
      }

      const db = await veritabaniOku();
      const hesap = db.kullanicilar[ad];
      if (!hesap || hesap.sifreHash !== sifreHashle(String(sifre || ""))) {
        return jsonYanit(res, 401, { hata: "Yetkisiz işlem." });
      }
      if (hesap.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız engellendi." });
      }
      if ((hesap.durum.stok || 0) < miktar) {
        return jsonYanit(res, 400, { hata: "Yetersiz stok." });
      }

      hesap.durum.stok -= miktar;
      const ilan = {
        id: crypto.randomUUID(),
        satici: ad,
        adet: miktar,
        birimFiyat: fiyat,
        olusturmaZamani: new Date().toISOString()
      };
      db.pazar.push(ilan);
      logEkle(db, ip, ad, `Pazara ilan koydu: ${miktar} adet @ ${fiyat}`);
      await veritabaniYaz(db);

      return jsonYanit(res, 201, { mesaj: "İlan eklendi.", ilan, pazar: db.pazar, durum: hesap.durum });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  if (req.method === "POST" && yol === "/api/pazar/al") {
    try {
      const { kullaniciAdi, sifre, ilanId, adet } = await govdeOku(req);
      const ad = kullaniciAdiTemizle(kullaniciAdi);
      const alimAdet = Math.floor(Number(adet || 1));

      const db = await veritabaniOku();
      const alici = db.kullanicilar[ad];
      if (!alici || alici.sifreHash !== sifreHashle(String(sifre || ""))) {
        return jsonYanit(res, 401, { hata: "Yetkisiz işlem." });
      }
      if (alici.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız engellendi." });
      }

      const ilanIndex = db.pazar.findIndex((i) => i.id === ilanId);
      if (ilanIndex === -1) {
        return jsonYanit(res, 404, { hata: "İlan bulunamadı." });
      }
      const ilan = db.pazar[ilanIndex];
      if (alimAdet <= 0 || alimAdet > ilan.adet) {
        return jsonYanit(res, 400, { hata: "Geçersiz alım adedi." });
      }

      const toplamTutar = alimAdet * ilan.birimFiyat;
      if ((alici.durum.altin || 0) < toplamTutar) {
        return jsonYanit(res, 400, { hata: "Yetersiz altın." });
      }

      const { vergi, net } = vergiHesapla(toplamTutar);
      alici.durum.altin -= toplamTutar;
      alici.durum.stok = (alici.durum.stok || 0) + alimAdet;

      const satici = db.kullanicilar[ilan.satici];
      if (satici) {
        satici.durum.altin = (satici.durum.altin || 0) + net;
        satici.durum.toplamVergi = (satici.durum.toplamVergi || 0) + vergi;
      }

      ilan.adet -= alimAdet;
      if (ilan.adet <= 0) {
        db.pazar.splice(ilanIndex, 1);
      }

      logEkle(db, ip, ad, `Pazardan ${alimAdet} adet aldı (${ilan.satici})`);
      await veritabaniYaz(db);

      return jsonYanit(res, 200, {
        mesaj: "Alım başarılı.",
        durum: alici.durum,
        pazar: db.pazar
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  if (req.method === "GET" && yol === "/api/admin/ozet") {
    try {
      const sorguAnahtar = urlParca.searchParams.get("adminAnahtari");
      if (!adminYetkiliMi(req, null, sorguAnahtar)) {
        return jsonYanit(res, 401, { hata: "Admin anahtarı geçersiz." });
      }
      const db = await veritabaniOku();
      return jsonYanit(res, 200, {
        kullanicilar: db.kullanicilar,
        pazar: db.pazar,
        islemLoglari: db.islemLoglari
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  if (req.method === "POST" && yol === "/api/admin/veriler") {
    try {
      const govde = await govdeOku(req);
      if (!adminYetkiliMi(req, govde)) {
        return jsonYanit(res, 401, { hata: "Admin anahtarı geçersiz." });
      }
      const db = await veritabaniOku();
      return jsonYanit(res, 200, {
        kullanicilar: db.kullanicilar,
        pazar: db.pazar,
        islemLoglari: db.islemLoglari
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  if (req.method === "POST" && yol === "/api/admin/mudahale") {
    try {
      const govde = await govdeOku(req);
      if (!adminYetkiliMi(req, govde)) {
        return jsonYanit(res, 401, { hata: "Admin anahtarı geçersiz." });
      }

      const hedefAd = kullaniciAdiTemizle(
        govde.hedefKullanici || govde.kullaniciAdi || govde.hedef || govde.oyuncu
      );
      const islem = String(govde.islem || govde.aksiyon || govde.tur || "")
        .trim()
        .toLowerCase();

      const db = await veritabaniOku();
      const hesap = db.kullanicilar[hedefAd];
      if (!hesap) {
        return jsonYanit(res, 404, { hata: "Hedef oyuncu bulunamadı." });
      }

      hesap.durum = durumNormalizeSunucu(hesap.durum, varsayilanOyuncuDurumu());
      let mesaj = "Müdahale uygulandı.";

      if (["altin_guncelle", "altin", "altin_ekle", "altin_degistir"].includes(islem)) {
        const fark = Math.floor(Number(govde.altinFark ?? govde.miktar ?? govde.altin ?? 0));
        if (!Number.isFinite(fark)) {
          return jsonYanit(res, 400, { hata: "Geçerli bir altın değeri girin." });
        }
        hesap.durum.altin = Math.max(0, (hesap.durum.altin || 0) + fark);
        mesaj = `${hedefAd} altını güncellendi (Yeni Altın: ${hesap.durum.altin}).`;
        logEkle(db, ip, hedefAd, `Admin altın müdahalesi (${fark >= 0 ? "+" : ""}${fark})`);
      } else if (["vergi_sil", "vergi_borcu_sil", "vergi_sifirla", "vergi"].includes(islem)) {
        hesap.durum.vergiBorcu = 0;
        mesaj = `${hedefAd} oyuncusunun vergi borcu silindi.`;
        logEkle(db, ip, hedefAd, "Admin vergi borcunu sildi");
      } else if (["engelle", "ban", "engel_koy", "yasakla"].includes(islem)) {
        hesap.engelli = true;
        mesaj = `${hedefAd} engellendi.`;
        logEkle(db, ip, hedefAd, "Admin tarafından engellendi");
      } else if (["engel_kaldir", "unban", "engeli_kaldir", "engel_ac"].includes(islem)) {
        hesap.engelli = false;
        mesaj = `${hedefAd} oyuncusunun engeli kaldırıldı.`;
        logEkle(db, ip, hedefAd, "Admin tarafından engeli kaldırıldı");
      } else {
        return jsonYanit(res, 400, { hata: `Geçersiz müdahale işlemi: ${islem || "bos"}` });
      }

      await veritabaniYaz(db);

      return jsonYanit(res, 200, {
        mesaj,
        kullanicilar: db.kullanicilar,
        pazar: db.pazar,
        islemLoglari: db.islemLoglari
      });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  return jsonYanit(res, 404, { hata: "Bulunamadı." });
});

sunucu.listen(PORT, async () => {
  console.log(`Sunucu ${PORT} portunda calisiyor.`);
  if (MONGODB_URI) {
    try {
      await mongoBaglan();
    } catch (e) {
      console.error("MongoDB baglanti hatasi:", e.message);
    }
  }
});