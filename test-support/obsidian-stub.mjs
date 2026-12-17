import { TestElement } from './obsidian-dom.mjs';

export class App {}
export class TFile {
  constructor(path) {
    this.path = path;
    this.name = path.split('/').at(-1);
    this.basename = this.name.replace(/\.[^.]+$/, '');
  }
}
export class TFolder {
  constructor(path) { this.path = path; }
}
export function normalizePath(path) { return path.replace(/\\/g, '/'); }
export function stringifyYaml(value) { return JSON.stringify(value); }

export class Modal {
  static opened = null;
  constructor(app) { this.app = app; this.contentEl = new TestElement(); this.modalEl = new TestElement(); }
  open() { Modal.opened = this; this.onOpen(); }
  close() { this.onClose(); }
  onOpen() {}
  onClose() {}
  setTitle(title) { this.title = title; }
}
export class Notice {
  static messages = [];
  constructor(message) { Notice.messages.push(message); }
}
export class Plugin {
  constructor(app) { this.app = app; }
  registerMarkdownCodeBlockProcessor() {}
}
export class MarkdownRenderChild {
  constructor(containerEl) { this.containerEl = containerEl; }
}
export class ItemView extends Plugin {
  constructor(leaf) { super(leaf.app); this.containerEl = new TestElement(); this.contentEl = this.containerEl.createDiv(); }
}
export class WorkspaceLeaf {}
export class PluginSettingTab {}
export class Setting {}
export const Platform = { isDesktopApp: true };
export function moment(value) {
  const date = new Date(`${value ?? '2026-08-22'}T00:00:00Z`);
  const result = {
    format: (pattern) => pattern === 'HH:mm' ? date.toISOString().slice(11, 16) : date.toISOString().slice(0, 10),
    clone: () => moment(result.format()),
    startOf: () => result,
    add: (amount) => { date.setUTCDate(date.getUTCDate() + amount); return result; },
    subtract: (amount) => result.add(-amount),
    diff: (other) => Math.round((date - new Date(`${other.format()}T00:00:00Z`)) / 86400000),
    isSameOrBefore: (other) => result.diff(other) <= 0,
    isValid: () => Number.isFinite(date.getTime()),
    year: () => date.getUTCFullYear(),
    month: () => date.getUTCMonth(),
      hours: () => date.getUTCHours(),
      minutes: () => date.getUTCMinutes(),
  };
  return result;
}
export function setIcon() {}
export function setTooltip() {}
export function addIcon() {}
/** Provider requests from the coach: tests set the answer and read what was sent. */
export const requestUrlCalls = [];
let requestUrlAnswer = async () => ({ status: 200, text: '', headers: {}, json: null, arrayBuffer: new ArrayBuffer(0) });
export function answerRequestUrl(answer) { requestUrlAnswer = answer; }
export function requestUrl(request) {
  requestUrlCalls.push(request);
  return requestUrlAnswer(request);
}
