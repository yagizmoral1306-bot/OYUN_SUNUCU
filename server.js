const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = 3000;
const KLASOR = __dirname;
const DB_DOSYASI = path.join(KLASOR, "veritabani.json");
const ADMIN_ANAHTARI = "admin123"; // İstersen burayı kendi şifrenle değiştir

const GUNCEL_FIYAT = 13;
const FIYAT_SURUMU = "fiyat_13_v2";
const IKI_SAAT_MS = 2 * 60 * 60 * 1000;
const HIZLI_GUN_BEDELI = 5000;

function varsayilanVeritabani() {
  return {
    kullanicilar: {}, // kullaniciAdi -> { sifreHash, telefon, ipListesi, engelli, durum }
    pazar: [],       // { id, satici, adet, birimFiyat, olusturmaZamani }
    islemLoglari: [] // { zaman, ip, kullanici, aksiyon }
  };
}

function veritabaniOku() {
  try {
    if (!fs.existsSync(DB_DOSYASI)) {
      const ilk = varsayilanVeritabani();
      fs.writeFileSync(DB_DOSYASI, JSON.stringify(ilk, null, 2), "utf8");
      return ilk;
    }
    const ham = fs.readFileSync(DB_DOSYASI, "utf8");
    const veri = JSON.parse(ham);
    return {
      kullanicilar: veri.kullanicilar && typeof veri.kullanicilar === "object" ? veri.kullanicilar : {},
      pazar: Array.isArray(veri.pazar) ? veri.pazar : [],
      islemLoglari: Array.isArray(veri.islemLoglari) ? veri.islemLoglari : []
    };
  } catch (e) {
    return varsayilanVeritabani();
  }
}

function veritabaniYaz(db) {
  fs.writeFileSync(DB_DOSYASI, JSON.stringify(db, null, 2), "utf8");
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
    const db = veritabaniOku();
    return jsonYanit(res, 200, {
      durum: "calisiyor",
      ip,
      pazar: db.pazar
    });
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

      const db = veritabaniOku();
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
      veritabaniYaz(db);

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
      const db = veritabaniOku();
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
      veritabaniYaz(db);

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
  if (req.method === "POST" && yol === "/api/kaydet") {
    try {
      const { kullaniciAdi, sifre, durum } = await govdeOku(req);
      const ad = String(kullaniciAdi || "").trim();
      const db = veritabaniOku();
      const hesap = db.kullanicilar[ad];

      if (!hesap || hesap.sifreHash !== sifreHashle(String(sifre || ""))) {
        return jsonYanit(res, 401, { hata: "Yetkisiz istek." });
      }
      if (hesap.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız engelli." });
      }

      if (!hesap.ipListesi.includes(ip)) {
        hesap.ipListesi.push(ip);
      }

      if (durum && typeof durum === "object") {
        hesap.durum = {
          gun: Math.max(1, Number(durum.gun) || hesap.durum.gun),
          altin: Math.max(0, Number(durum.altin) ?? hesap.durum.altin),
          banka: Math.max(0, Number(durum.banka) ?? hesap.durum.banka),
          stok: Math.max(0, Number(durum.stok) ?? hesap.durum.stok),
          fiyat: Math.max(1, Number(durum.fiyat) || GUNCEL_FIYAT),
          toplamVergi: Math.max(0, Number(durum.toplamVergi) ?? hesap.durum.toplamVergi),
          vergiBorcu: Math.max(0, Number(durum.vergiBorcu) ?? hesap.durum.vergiBorcu),
          sonGunBitisZamani: Math.max(0, Number(durum.sonGunBitisZamani) ?? hesap.durum.sonGunBitisZamani),
          fiyatSurumu: FIYAT_SURUMU
        };
      }

      veritabaniYaz(db);
      return jsonYanit(res, 200, { durum: hesap.durum });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  // Ortak pazara ürün koy
  if (req.method === "POST" && yol === "/api/pazar/koy") {
    try {
      const { kullaniciAdi, sifre, adet, birimFiyat } = await govdeOku(req);
      const ad = String(kullaniciAdi || "").trim();
      const miktar = Math.floor(Number(adet));
      const fiyat = Math.floor(Number(birimFiyat));

      const db = veritabaniOku();
      const hesap = db.kullanicilar[ad];
      if (!hesap || hesap.sifreHash !== sifreHashle(String(sifre || ""))) {
        return jsonYanit(res, 401, { hata: "Yetkisiz istek." });
      }
      if (hesap.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız engelli." });
      }
      if (!Number.isFinite(miktar) || miktar <= 0 || !Number.isFinite(fiyat) || fiyat <= 0) {
        return jsonYanit(res, 400, { hata: "Geçerli adet ve birim fiyat girin." });
      }
      if (hesap.durum.stok < miktar) {
        return jsonYanit(res, 400, { hata: "Yeterli buğday stoğunuz yok." });
      }

      hesap.durum.stok -= miktar;
      const ilan = {
        id: crypto.randomUUID(),
        satici: ad,
        adet: miktar,
        birimFiyat: fiyat,
        olusturmaZamani: Date.now()
      };
      db.pazar.push(ilan);
      logEkle(db, ip, ad, `Pazara ${miktar} buğday koydu (Birim: ${fiyat} Altın)`);
      veritabaniYaz(db);

      return jsonYanit(res, 200, { ilan, durum: hesap.durum, pazar: db.pazar });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  // Ortak pazardan ürün al
  if (req.method === "POST" && yol === "/api/pazar/al") {
    try {
      const { kullaniciAdi, sifre, ilanId, adet } = await govdeOku(req);
      const ad = String(kullaniciAdi || "").trim();
      const istenenAdet = Math.floor(Number(adet));

      const db = veritabaniOku();
      const alici = db.kullanicilar[ad];
      if (!alici || alici.sifreHash !== sifreHashle(String(sifre || ""))) {
        return jsonYanit(res, 401, { hata: "Yetkisiz istek." });
      }
      if (alici.engelli) {
        return jsonYanit(res, 403, { hata: "Hesabınız engelli." });
      }

      const ilanIndex = db.pazar.findIndex((item) => item.id === ilanId);
      if (ilanIndex === -1) {
        return jsonYanit(res, 404, { hata: "İlan bulunamadı veya tükendi." });
      }

      const ilan = db.pazar[ilanIndex];
      const alinacak = Math.min(istenenAdet > 0 ? istenenAdet : ilan.adet, ilan.adet);
      const toplamTutar = alinacak * ilan.birimFiyat;

      if (alici.durum.altin < toplamTutar) {
        return jsonYanit(res, 400, { hata: "Yeterli altınınız yok." });
      }

      const { vergi, net } = vergiHesapla(ilan.birimFiyat);
      const saticiNet = alinacak * net;
      const saticiVergi = alinacak * vergi;

      alici.durum.altin -= toplamTutar;
      alici.durum.stok += alinacak;

      const satici = db.kullanicilar[ilan.satici];
      if (satici) {
        satici.durum.altin += saticiNet;
        satici.durum.toplamVergi += saticiVergi;
        satici.durum.vergiBorcu += saticiVergi;
      }

      ilan.adet -= alinacak;
      if (ilan.adet <= 0) {
        db.pazar.splice(ilanIndex, 1);
      }

      logEkle(db, ip, ad, `${ilan.satici} ilanından ${alinacak} buğday aldı (${toplamTutar} Altın)`);
      veritabaniYaz(db);

      return jsonYanit(res, 200, { durum: alici.durum, pazar: db.pazar });
    } catch (e) {
      return jsonYanit(res, 400, { hata: e.message });
    }
  }

  // Admin paneli: oyuncu listesi, IP'ler, engelleme, altın ekleme, vergi borcu silme
  if (yol.startsWith("/api/admin/")) {
    const gelenAnahtar = req.headers["x-admin-key"];
    if (gelenAnahtar !== ADMIN_ANAHTARI) {
      return jsonYanit(res, 403, { hata: "Admin anahtarı geçersiz." });
    }

    const db = veritabaniOku();

    if (req.method === "GET" && yol === "/api/admin/ozet") {
      // Çoklu hesapta aynı IP kullananları tespit et
      const ipKullanicilari = {};
      for (const [kAdi, kVeri] of Object.entries(db.kullanicilar)) {
        for (const kIp of kVeri.ipListesi || []) {
          if (!ipKullanicilari[kIp]) ipKullanicilari[kIp] = [];
          ipKullanicilari[kIp].push(kAdi);
        }
      }
      const cokluIpListesi = Object.entries(ipKullanicilari)
        .filter(([, liste]) => liste.length > 1)
        .map(([ipAdresi, kullanicilar]) => ({ ip: ipAdresi, kullanicilar }));

      const oyuncular = Object.entries(db.kullanicilar).map(([kAdi, kVeri]) => ({
        kullaniciAdi: kAdi,
        telefon: kVeri.telefon,
        engelli: Boolean(kVeri.engelli),
        ipListesi: kVeri.ipListesi || [],
        durum: kVeri.durum
      }));

      return jsonYanit(res, 200, {
        oyuncular,
        cokluIpListesi,
        pazar: db.pazar,
        islemLoglari: db.islemLoglari
      });
    }

    if (req.method === "POST" && yol === "/api/admin/mudahale") {
      try {
        const { hedefKullanici, engelli, altinEkle, vergiBorcuSil } = await govdeOku(req);
        const hedef = db.kullanicilar[String(hedefKullanici || "").trim()];
        if (!hedef) {
          return jsonYanit(res, 404, { hata: "Hedef kullanıcı bulunamadı." });
        }

        if (typeof engelli === "boolean") {
          hedef.engelli = engelli;
        }
        if (Number.isFinite(Number(altinEkle)) && Number(altinEkle) !== 0) {
          hedef.durum.altin = Math.max(0, hedef.durum.altin + Number(altinEkle));
        }
        if (vergiBorcuSil === true) {
          hedef.durum.vergiBorcu = 0;
        }

        logEkle(
          db,
          ip,
          "ADMIN",
          `${hedefKullanici} için müdahale (engelli=${hedef.engelli}, altinEkle=${altinEkle || 0}, vergiSil=${Boolean(vergiBorcuSil)})`
        );
        veritabaniYaz(db);

        return jsonYanit(res, 200, { mesaj: "Müdahale uygulandı.", oyuncu: hedef });
      } catch (e) {
        return jsonYanit(res, 400, { hata: e.message });
      }
    }
  }

  return jsonYanit(res, 404, { hata: "Sayfa veya uç bulunamadı." });
});

sunucu.listen(PORT, () => {
  console.log(`Sunucu http://localhost:${PORT} adresinde calisiyor...`);
});