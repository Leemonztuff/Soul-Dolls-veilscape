import fs from 'fs';
import path from 'path';
import https from 'https';

const icons = [
  'spell_arcane_blast.jpg',
  'spell_holy_divineprotection.jpg',
  'spell_nature_cyclone.jpg',
  'spell_fire_immolation.jpg',
  'spell_frost_frostbolt02.jpg',
  'spell_nature_swiftness.jpg',
  'spell_shadow_shadowfury.jpg',
  'spell_holy_blessingofprotection.jpg',
  'spell_shadow_lifedrain.jpg'
];

const dir = path.join(process.cwd(), 'public', 'assets', '2d', 'icons', 'spells');
if (!fs.existsSync(dir)) {
  fs.mkdirSync(dir, { recursive: true });
}

async function downloadIcon(icon) {
  const url = `https://wow.zamimg.com/images/wow/icons/large/${icon}`;
  const dest = path.join(dir, icon);
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`Failed to get ${icon}: status ${res.statusCode}`));
        return;
      }
      const fileStream = fs.createWriteStream(dest);
      res.pipe(fileStream);
      fileStream.on('finish', () => {
        fileStream.close();
        console.log(`Downloaded ${icon}`);
        resolve();
      });
    }).on('error', (err) => {
      fs.unlink(dest, () => {});
      reject(err);
    });
  });
}

async function main() {
  for (const icon of icons) {
    try {
      await downloadIcon(icon);
    } catch (e) {
      console.error(`Error downloading ${icon}:`, e.message);
    }
  }
}

main();
