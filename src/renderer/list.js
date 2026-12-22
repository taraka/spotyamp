// A selectable list of rows, as used by the playlist and the media library.
export class List {
  rows = [];
  selected = -1;

  // `describe(row, index)` returns { name, detail, className }, or `cells` in
  // place of the first two. Rows with `heading` set can't be selected.
  // `onMenu` is for right-clicks.
  constructor(element, { describe, onOpen, onSelect = () => {}, onMenu = () => {} }) {
    this.element = element;
    this.describe = describe;
    this.onOpen = onOpen;
    this.onSelect = onSelect;
    const indexOf = (e) => {
      const li = e.target.closest('li[data-index]');
      return li ? Number(li.dataset.index) : -1;
    };
    element.addEventListener('mousedown', (e) => this.select(indexOf(e), { scroll: false }));
    element.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const row = this.rows[indexOf(e)];
      if (row && !row.heading) onMenu(row);
    });
    element.addEventListener('dblclick', (e) => {
      if (this.rows[indexOf(e)] && !this.rows[indexOf(e)].heading) this.open();
    });
  }

  get selectedRow() { return this.rows[this.selected]; }

  // `note` is an explanation to show below the rows.
  set(rows, note) {
    this.rows = [];
    this.selected = -1;
    this.element.replaceChildren();
    this.append(rows);
    if (note) this.setNote(note);
  }

  append(rows) {
    const start = this.rows.length;
    this.rows.push(...rows);
    this.element.append(...rows.map((row, i) => this.#render(row, start + i)));
  }

  setNote(text) {
    this.element.querySelector('.note')?.remove();
    if (!text) return;
    const li = document.createElement('li');
    li.className = 'note';
    li.textContent = text;
    this.element.append(li);
  }

  #render(row, index) {
    const { name, detail = '', className = '', cells = [name, detail] } = this.describe(row, index);
    const li = document.createElement('li');
    for (const text of cells) {
      const span = document.createElement('span');
      span.textContent = text;
      li.append(span);
    }
    li.className = row.heading ? 'heading' : className;
    li.dataset.index = index;
    return li;
  }

  item(index) { return index >= 0 && index < this.rows.length ? this.element.children[index] : null; }

  select(index, { scroll = true } = {}) {
    if (!this.rows[index] || this.rows[index].heading) return;
    this.item(this.selected)?.classList.remove('selected');
    this.selected = index;
    this.item(index).classList.add('selected');
    if (scroll) this.item(index).scrollIntoView({ block: 'nearest' });
    this.onSelect(index);
  }

  move(by) {
    const step = Math.sign(by);
    let index = Math.min(this.rows.length - 1, Math.max(0, this.selected + by));
    if (this.rows[index]?.heading) index += this.rows[index + step] ? step : -step;
    this.select(index);
  }

  open() { if (this.selectedRow) this.onOpen(this.selectedRow, this.selected); }

  get keys() {
    const page = () => Math.max(1, Math.floor(this.element.clientHeight / 11) - 1);
    return {
      ArrowUp: () => this.move(-1),
      ArrowDown: () => this.move(1),
      PageUp: () => this.move(-page()),
      PageDown: () => this.move(page()),
      Home: () => this.move(-this.rows.length),
      End: () => this.move(this.rows.length),
      Enter: () => this.open(),
    };
  }
}
