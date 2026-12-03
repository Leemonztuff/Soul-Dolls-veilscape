// Renders whatever the DialogueRunner emits: speaker, line, and the choices
// that passed their conditions. Number keys pick options; Esc backs out.

export class DialoguePanel {
  constructor(container, runner, input) {
    this.runner = runner;
    this.input = input;

    const el = document.createElement('div');
    el.innerHTML = `
      <style>
        #dlg { position: absolute; left: 50%; bottom: 110px; transform: translateX(-50%);
          width: min(620px, 90vw); background: #14111c;
          border: 4px solid #a67f46; border-radius: 0px; padding: 18px 22px;
          color: #f1e6c8; font-family: 'Pixelify Sans', sans-serif; display: none;
          box-shadow: 6px 6px 0px #0b090e; }
        #dlg .sp { color: #e8b84a; font-family: 'Silkscreen', monospace; font-size: 12px; letter-spacing: 2px; margin-bottom: 7px; text-transform: uppercase; }
        #dlg .tx { font-family: 'IM Fell English', serif; font-size: 16px; line-height: 1.6; margin-bottom: 14px; color: #f1e6c8; }
        #dlg .ch { display: flex; flex-direction: column; gap: 7px; }
        #dlg .op { padding: 9px 13px; border-radius: 0px; cursor: pointer; font-size: 14px;
          border: 2px solid #5c4227; background: #24123a; color: #f1e6c8;
          box-shadow: 2px 2px 0px #0b090e; transition: background 0.14s, border-color 0.14s; }
        #dlg .op:hover { background: #3c1c6f; border-color: #a67f46; color: #fff; }
        #dlg .op .k { color: #f4d072; font-family: 'Silkscreen', monospace; margin-right: 9px; }
        #dlg .hint { margin-top: 10px; font-family: 'Silkscreen', monospace; font-size: 10px; color: #a79ba7; letter-spacing: 1px; }
      </style>
      <div id="dlg">
        <div class="sp"></div><div class="tx"></div><div class="ch"></div>
        <div class="hint">1–9 choose &nbsp;·&nbsp; Esc leave</div>
      </div>
    `;
    container.appendChild(el);
    this.el = el.querySelector('#dlg');
    this.spEl = el.querySelector('.sp');
    this.txEl = el.querySelector('.tx');
    this.chEl = el.querySelector('.ch');

    runner.onNode = (node, choices) => this.show(node, choices);
    runner.onEnd = () => { this.el.style.display = 'none'; };
  }

  show(node, choices) {
    this.el.style.display = 'block';
    this.spEl.textContent = node.speaker ?? '';
    this.txEl.textContent = node.text ?? '';
    this.chEl.innerHTML = '';
    this._count = choices.length;
    choices.forEach((c, i) => {
      const d = document.createElement('div');
      d.className = 'op';
      d.innerHTML = `<span class="k">${i + 1}</span>${c.label}`;
      d.onclick = () => this.runner.choose(i);
      this.chEl.appendChild(d);
    });
    if (!choices.length) {
      const d = document.createElement('div');
      d.className = 'op';
      d.innerHTML = '<span class="k">1</span>Continue';
      d.onclick = () => this.runner.end();
      this.chEl.appendChild(d);
      this._count = 1;
      this._terminal = true;
    } else {
      this._terminal = false;
    }
    if (document.pointerLockElement) document.exitPointerLock();
  }

  update() {
    if (!this.runner.active) return;
    if (this.input.wasPressed('Escape')) { this.runner.end(); return; }
    for (let i = 0; i < Math.min(this._count ?? 0, 9); i++) {
      if (this.input.wasPressed(`Digit${i + 1}`)) {
        if (this._terminal) this.runner.end();
        else this.runner.choose(i);
        return;
      }
    }
  }
}
