(function () {
  function vergiKutusunuYerlestir() {
    if (document.getElementById("vergiOdemeMiktar")) return;

    const tamOdeBtn = document.querySelector('[onclick*="vergiTamaminiOde"]');
    const miktarOdeBtn = document.querySelector('[onclick*="vergiMiktarOde"]');
    const hedefBtn = miktarOdeBtn || tamOdeBtn;

    if (!hedefBtn || !hedefBtn.parentElement) return;

    const kutuDiv = document.createElement("div");
    kutuDiv.style.marginBottom = "10px";

    const etiket = document.createElement("label");
    etiket.htmlFor = "vergiOdemeMiktar";
    etiket.textContent = "Ödenecek Tutar (Altın): ";
    etiket.style.display = "block";
    etiket.style.marginBottom = "4px";

    const girdi = document.createElement("input");
    girdi.type = "number";
    girdi.id = "vergiOdemeMiktar";
    girdi.min = "1";
    girdi.value = "20";
    girdi.placeholder = "Miktar gir";

    kutuDiv.appendChild(etiket);
    kutuDiv.appendChild(girdi);
    hedefBtn.parentElement.insertBefore(kutuDiv, hedefBtn);
  }

  window.vergiMiktarOde = function () {
    vergiKutusunuYerlestir();
    if (typeof durum === "undefined") return;

    const kutu = document.getElementById("vergiOdemeMiktar");
    const istenen = Math.floor(Number(kutu ? kutu.value : 0));

    if (!Number.isFinite(istenen) || istenen <= 0) {
      if (typeof mesajYaz === "function") {
        mesajYaz("vergiMesaj", "Geçerli ve sıfırdan büyük bir tutar gir.", true);
      }
      return;
    }

    if (durum.vergiBorcu <= 0) {
      if (typeof mesajYaz === "function") {
        mesajYaz("vergiMesaj", "Ödenecek vergi borcun bulunmuyor.");
      }
      return;
    }

    if (durum.altin <= 0) {
      if (typeof mesajYaz === "function") {
        mesajYaz("vergiMesaj", "Vergi ödemek için altının yok.", true);
      }
      return;
    }

    const odenecek = Math.min(istenen, durum.vergiBorcu, durum.altin);
    durum.altin -= odenecek;
    durum.vergiBorcu -= odenecek;

    if (typeof kaydet === "function") kaydet();
    if (typeof ekraniGuncelle === "function") ekraniGuncelle();

    if (typeof mesajYaz === "function") {
      if (durum.vergiBorcu === 0) {
        mesajYaz("vergiMesaj", `${odenecek} Altın vergi borcu ödendi. Borcun tamamen kapandı.`);
      } else {
        mesajYaz("vergiMesaj", `${odenecek} Altın ödendi. Kalan vergi borcu: ${durum.vergiBorcu} Altın.`);
      }
    }
  };

  window.vergiTamaminiOde = function () {
    if (typeof durum === "undefined") return;

    if (durum.vergiBorcu <= 0) {
      if (typeof mesajYaz === "function") {
        mesajYaz("vergiMesaj", "Ödenecek vergi borcun bulunmuyor.");
      }
      return;
    }

    if (durum.altin <= 0) {
      if (typeof mesajYaz === "function") {
        mesajYaz("vergiMesaj", "Vergi borcunu ödemek için altının yok.", true);
      }
      return;
    }

    const odenecek = Math.min(durum.altin, durum.vergiBorcu);
    durum.altin -= odenecek;
    durum.vergiBorcu -= odenecek;

    if (typeof kaydet === "function") kaydet();
    if (typeof ekraniGuncelle === "function") ekraniGuncelle();

    if (typeof mesajYaz === "function") {
      if (durum.vergiBorcu === 0) {
        mesajYaz("vergiMesaj", `${odenecek} Altın vergi borcu ödendi. Borcun kalmadı.`);
      } else {
        mesajYaz("vergiMesaj", `${odenecek} Altın ödendi. Kalan vergi borcu: ${durum.vergiBorcu} Altın.`);
      }
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", vergiKutusunuYerlestir);
  } else {
    vergiKutusunuYerlestir();
  }
})();