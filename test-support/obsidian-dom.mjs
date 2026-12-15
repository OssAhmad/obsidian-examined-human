/** Small Obsidian DOM double for testing confirmation controls and cancellation. */
export class TestElement {
  constructor(tag = 'div', options = {}) {
    this.tag = tag;
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = {};
    this.className = options.cls ?? '';
    this.textContent = options.text ?? '';
    this.attributes = { ...options.attr };
    this.type = options.type;
    this.value = options.value ?? '';
    this.style = { setProperty() {} };
    this.checked = false;
    this.disabled = false;
    this.isConnected = true;
    this.dataset = {};
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.scrollHeight = 0;
    this.scrollWidth = 0;
    this.clientHeight = 0;
    this.clientWidth = 0;
  }
  get ownerDocument() { return { createElement: (tag) => new TestElement(tag) }; }
  set ownerDocument(value) { Object.defineProperty(this,'ownerDocument',{configurable:true,writable:true,value}); }
  get classList() {
    const has=(name)=>this.className.split(/\s+/).includes(name);
    const add=(...names)=>{this.className=[...new Set([...this.className.split(/\s+/).filter(Boolean),...names])].join(' ');};
    const remove=(...names)=>{this.className=this.className.split(/\s+/).filter(name=>name&&!names.includes(name)).join(' ');};
    return {add,remove,contains:has,toggle:(name,force=!has(name))=>{if(force)add(name);else remove(name);return force;}};
  }
  set classList(value) { Object.defineProperty(this,'classList',{configurable:true,value}); }
  createEl(tag, options) { const child = new TestElement(tag, options); this.appendChild(child); return child; }
  createDiv(options) { return this.createEl('div', options); }
  createSpan(options) { return this.createEl('span', options); }
  addClass(value) { this.className += ` ${value}`; }
  removeClass(value) { this.className = this.className.replace(value, ''); }
  setText(value) { this.textContent = value; }
  focus() {}
  appendText(value) { this.textContent += value; }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  append(...children) { for (const child of children) this.appendChild(child); }
  appendChild(child) { child.parent = this; this.children.push(child); }
  prepend(child) { if (child.parent) child.parent.children = child.parent.children.filter(el => el !== child); child.parent = this; this.children.unshift(child); }
  replaceChildren(...children) { this.empty(); this.append(...children); }
  empty() { for (const element of this.children.flatMap((child) => child.all())) element.isConnected = false; this.children = []; this.scrollTop = 0; this.scrollLeft = 0; }
  remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  querySelectorAll(selector) {
    const descendants = this.children.flatMap((child) => child.all());
    if (/^\.[\w-]+$/.test(selector)) return descendants.filter(el => el.className.split(/\s+/).includes(selector.slice(1)));
    return descendants;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  contains(target) { return this.all().includes(target); }
  addEventListener(name, listener) { (this.listeners[name] ??= []).push(listener); }
  trigger(name, event = {}) {
    const normalized = { stopPropagation() {}, preventDefault() {}, ...event };
    for (const listener of this.listeners[name] ?? []) listener(normalized);
  }
  click() { this.trigger('click'); }
  all() { return [this, ...this.children.flatMap((child) => child.all())]; }
  text() { return this.all().map((element) => element.textContent).join('\n'); }
}
