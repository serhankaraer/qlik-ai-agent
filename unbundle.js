#!/usr/bin/env node
/**
 * qlik-ai-agent.bundle.txt dosyasını orijinal dosya/klasör yapısına geri açar.
 * Bağımlılık gerektirmez (Node.js 16+).
 *
 * Kullanım:
 *   node unbundle.js [bundle-dosyası] [hedef-klasör] [--force]
 *   node unbundle.js                                   # qlik-ai-agent.bundle.txt -> ./qlik-ai-agent
 *   node unbundle.js qlik-ai-agent.bundle.txt .     # bulunduğun klasöre aç
 *
 * Mevcut dosyaların üzerine yazmak için --force verin.
 * Açtıktan sonra: cd <hedef> && npm install && npm test
 */
'use strict';
const fs = require('fs');
const path = require('path');

const START = '<<<<<<<<<< BUNDLE FILE: ';
const END = '<<<<<<<<<< BUNDLE END: ';
const TAIL = ' >>>>>>>>>>';

const args = process.argv.slice(2);
const force = args.includes('--force');
const pos = args.filter((a) => a !== '--force');
const bundleFile = pos[0] || 'qlik-ai-agent.bundle.txt';
const target = path.resolve(pos[1] || 'qlik-ai-agent');

if (!fs.existsSync(bundleFile)) {
  console.error(`Bundle bulunamadı: ${bundleFile}`);
  process.exit(1);
}

// Windows'ta CRLF'ye çevrilmiş olabilir; satır sonlarını normalize et
const text = fs.readFileSync(bundleFile, 'utf8').replace(/\r\n/g, '\n');
const lines = text.split('\n');

let written = 0;
let skipped = 0;
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (!line.startsWith(START) || !line.endsWith(TAIL)) continue;
  const rel = line.slice(START.length, line.length - TAIL.length);
  const endMarker = `${END}${rel}${TAIL}`;
  const endIdx = lines.indexOf(endMarker, i + 1);
  if (endIdx < 0) {
    console.error(`Bitiş işareti yok: ${rel}`);
    process.exit(1);
  }

  // Güvenlik: hedef klasörün dışına yazmayı engelle
  const dest = path.resolve(target, rel);
  if (path.isAbsolute(rel) || !dest.startsWith(target + path.sep)) {
    console.error(`Geçersiz yol atlandı: ${rel}`);
    i = endIdx;
    continue;
  }

  // İçerik: başlangıç ile bitiş arasındaki satırlar. Bundle her dosyadan sonra bir '\n' ekler; onu çıkar.
  const content = lines.slice(i + 1, endIdx).join('\n');
  if (fs.existsSync(dest) && !force) {
    console.warn(`Zaten var, atlandı (üzerine yazmak için --force): ${rel}`);
    skipped++;
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, 'utf8');
    written++;
  }
  i = endIdx;
}

console.log(`${written} dosya yazıldı${skipped ? `, ${skipped} atlandı` : ''} -> ${target}`);
if (written + skipped === 0) {
  console.error('Bundle içinde dosya bulunamadı.');
  process.exit(1);
}
