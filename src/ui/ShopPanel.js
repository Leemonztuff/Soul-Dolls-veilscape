import { GEAR } from '../systems/Equipment.js';
import { ITEMS } from '../systems/Inventory.js';

// Mirefall's trader. Sell surplus reagents, buy draughts and gear.
const STOCK = ['healPotion', 'manaPotion', 'emberCap', 'frostLeaf', 'aetherDust'];
const PRICES = { healPotion: 45, manaPotion: 45, emberCap: 12, frostLeaf: 12, aetherDust: 30 };
const SELL_RATE = 0.5;

export class ShopPanel {
  constructor(container, inventory, equipment, player) {
    this.inv = inventory;
    this.gear = equipment;
    this.player = player;
    this.open = false;

    const el = document.createElement('div');
    el.innerHTML = `
      <style>
        #shop { position: absolute; inset: 0; display: none; align-items: center;
          justify-content: center; background: rgba(11,9,14,0.92); font-family: 'Pixelify Sans', sans-serif; }
        #shopsheet { width: min(820px, 92vw); max-height: 86vh; overflow-y: auto;
          background: #14111c;
          border: 4px solid #a67f46; border-radius: 0px; padding: 24px 28px;
          color: #f1e6c8; box-shadow: 6px 6px 0px #0b090e; }
        #shopsheet h2 { font-family: 'Jacquard 24', serif; font-size: 28px; letter-spacing: 6px;
          font-weight: normal; color: #f4d072; text-align: center; }
        #shopsheet .purse { color: #e8b84a; font-family: 'Silkscreen', monospace; font-size: 11px; letter-spacing: 1px; margin: 4px 0 16px; text-align: center; }
        #shopsheet h3 { font-family: 'Pixelify Sans', sans-serif; font-size: 14px; letter-spacing: 4px; color: #e8b84a; font-weight: 700;
          text-transform: uppercase; margin: 16px 0 9px; border-bottom: 1px solid #5c4227; padding-bottom: 4px; }
        .row { display: flex; flex-wrap: wrap; gap: 9px; }
        .card { border: 2px solid #5c4227; border-radius: 0px; padding: 9px 13px;
          background: #14111c; cursor: pointer; min-width: 168px;
          box-shadow: 2px 2px 0px #0b090e; transition: background 0.15s, border-color 0.15s; }
        .card:hover { background: #24123a; border-color: #a67f46; }
        .card.no { opacity: 0.4; cursor: default; }
        .card.on { border-color: #32a89c; background: rgba(50,168,156,0.15); }
        .card .t { font-size: 13.5px; display: flex; justify-content: space-between; gap: 10px; color: #f1e6c8; }
        .card .p { color: #e8b84a; font-family: 'Silkscreen', monospace; white-space: nowrap; }
        .card .d { font-family: 'IM Fell English', serif; font-size: 12.5px; color: #a79ba7; margin-top: 3px; line-height: 1.45; }
        #shopsheet .foot { margin-top: 18px; font-family: 'Silkscreen', monospace; font-size: 10px; color: #a79ba7;
          display: flex; justify-content: space-between; letter-spacing: 1px; }
      </style>
      <div id="shop"><div id="shopsheet">
        <h2>bramwell&rsquo;s wares</h2>
        <div class="purse"></div>
        <h3>draughts &amp; reagents</h3><div class="row buy"></div>
        <h3>sell from satchel</h3><div class="row sell"></div>
        <h3>wands</h3><div class="row wands"></div>
        <h3>amulets</h3><div class="row amulets"></div>
        <h3>robes</h3><div class="row robes"></div>
        <div class="foot"><span>Click to buy, sell or equip</span><span>F / Esc — leave</span></div>
      </div></div>
    `;
    container.appendChild(el);
    this.panel = el.querySelector('#shop');
    this.purse = el.querySelector('.purse');
    this.buyRow = el.querySelector('.row.buy');
    this.sellRow = el.querySelector('.row.sell');
    this.rows = {
      wand: el.querySelector('.row.wands'),
      amulet: el.querySelector('.row.amulets'),
      robe: el.querySelector('.row.robes'),
    };
  }

  card(title, price, desc, cls, onClick) {
    const d = document.createElement('div');
    d.className = `card ${cls}`;
    d.innerHTML = `<div class="t"><span>${title}</span><span class="p">${price}</span></div>` +
      (desc ? `<div class="d">${desc}</div>` : '');
    if (!cls.includes('no')) d.onclick = onClick;
    return d;
  }

  refresh() {
    this.purse.textContent = `${this.inv.crowns} crowns`;

    this.buyRow.innerHTML = '';
    for (const id of STOCK) {
      const it = ITEMS[id];
      const price = PRICES[id];
      const afford = this.inv.crowns >= price;
      this.buyRow.appendChild(this.card(
        `${it.glyph} ${it.name}`, `${price}c`, it.desc, afford ? '' : 'no',
        () => { this.inv.crowns -= price; this.inv.add(id, 1); this.refresh(); }));
    }

    this.sellRow.innerHTML = '';
    const held = Object.keys(this.inv.slots);
    if (!held.length) {
      this.sellRow.innerHTML = '<div class="d" style="color:#9a8a70">Nothing to sell.</div>';
    }
    for (const id of held) {
      const it = ITEMS[id];
      const price = Math.round((PRICES[id] ?? 10) * SELL_RATE);
      this.sellRow.appendChild(this.card(
        `${it.glyph} ${it.name} ×${this.inv.count(id)}`, `+${price}c`, '', '',
        () => {
          if (this.inv.remove(id, 1)) { this.inv.crowns += price; this.refresh(); }
        }));
    }

    for (const slot of ['wand', 'amulet', 'robe']) {
      const row = this.rows[slot];
      row.innerHTML = '';
      for (const [id, g] of Object.entries(GEAR)) {
        if (g.slot !== slot) continue;
        const owned = this.gear.owns(id);
        // Found-only pieces are never stocked; they appear here once you have
        // one, so the shop doubles as the place you re-equip them
        if (g.found && !owned) continue;
        const equipped = this.gear.equipped[slot] === id;
        const afford = this.inv.crowns >= g.price;
        const cls = equipped ? 'on' : (owned || afford) ? '' : 'no';
        const label = equipped ? 'equipped' : owned ? 'equip' : `${g.price}c`;
        row.appendChild(this.card(g.name, label, g.desc, cls, () => {
          if (owned) this.gear.equip(id);
          else this.gear.buy(id, this.inv);
          this.refresh();
        }));
      }
    }
  }

  toggle(force) {
    this.open = force ?? !this.open;
    this.panel.style.display = this.open ? 'flex' : 'none';
    if (this.open) {
      this.refresh();
      if (document.pointerLockElement) document.exitPointerLock();
    }
  }
}
