import './glass.js';
import { lessons } from './lessons.js';
const appearance = matchMedia('(prefers-color-scheme: dark)');
function updateAppearance() { document.documentElement.dataset.theme = appearance.matches ? 'dark' : 'light'; }
appearance.addEventListener('change', updateAppearance);
updateAppearance();

const $ = (s) => document.querySelector(s);
const bridge = window.webkit?.messageHandlers?.tutorial;
const state = window.jotProgress ?? JSON.parse(localStorage.getItem('jot-tutorial') || '{}');
const search = $('#search'), practice = $('#practice');
let index = Math.max(0, lessons.findIndex(l => l.id === state.current));
let step, offset, sequence;

function save() {
  state.current = lessons[index].id;
  if (bridge) bridge.postMessage(state);
  else localStorage.setItem('jot-tutorial', JSON.stringify(state));
}
const complete = l => Number(state[l.id]) === l.steps.length;
const number = i => String(i + 1).padStart(2, '0');
function element(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function list() {
  const count = lessons.filter(complete).length;
  $('#count').textContent = count + ' of ' + lessons.length + ' lessons complete';
  $('#progress').max = lessons.length;
  $('#progress').value = count;
  const nav = $('nav'), top = nav.scrollTop;
  nav.replaceChildren();
  const term = search.value.trim();
  const query = term.toLowerCase();
  // Vim is case-sensitive. Prefer a key label to incidental matches in prose.
  const exact = row => row[0].split(' · ').some(label => label.split(' then ')[0] === term);
  const shortcut = term && lessons.some(l => l.keys.some(exact));
  lessons.forEach((l, i) => {
    const match = shortcut ? l.keys.find(exact) : l.keys.find(row => row.join(' ').toLowerCase().includes(query));
    if (shortcut && !match) return;
    if (!match && ![l.title, l.intro, ...l.steps.flat()].join(' ').toLowerCase().includes(query)) return;
    const button = element('button', l.title);
    button.prepend(element('span', complete(l) ? '✓' : number(i)));
    if (query && match) button.append(element('small', match[0]));
    if (index === i) button.setAttribute('aria-current', 'step');
    button.onclick = () => openLesson(i);
    nav.append(button);
  });
  if (!nav.children.length) nav.append(element('p', 'No matches. Try “verse” or “Ctrl”.'));
  nav.scrollTop = top;
}

function openLesson(i) {
  index = i;
  search.value = '';
  const l = lessons[i];
  step = Math.min(l.steps.length, Number(state[l.id]) || 0);
  offset = 0;
  $('#number').textContent = 'Lesson ' + number(i) + ' / ' + lessons.length;
  $('h1').textContent = l.title;
  $('#intro').textContent = l.intro;
  $('dl').replaceChildren(...l.keys.map(([key, description]) => {
    const row = document.createElement('div');
    row.append(element('dt', key), element('dd', description));
    return row;
  }));
  $('#back').disabled = i === 0;
  $('article').scrollTop = 0;
  draw();
  $('nav [aria-current]').scrollIntoView({ block: 'nearest' });
  practice.focus({ preventScroll: true });
  if (practice.getBoundingClientRect().top > $('article').clientHeight) practice.scrollIntoView({ block: 'nearest' });
}

function draw() {
  const l = lessons[index];
  const done = step === l.steps.length;
  state[l.id] = String(step);
  save();
  list();
  $('pre').textContent = step ? l.steps[step - 1][2] : l.start;
  $('#next').textContent = lessons.every(complete) ? 'Finish tutorial' :
    index < lessons.length - 1 ? 'Next lesson →' : 'Resume unfinished →';
  $('#keys').replaceChildren();
  if (done) {
    sequence = [];
    $('#task').textContent = lessons.every(complete) ? 'You’ve completed the tutorial.' : 'Lesson complete';
    $('#hint').textContent = 'Review the shortcuts below or replay this exercise.';
    return;
  }
  const [action, task] = l.steps[step];
  $('#task').textContent = (step + 1) + '/' + l.steps.length + '   ' + task;
  const click = action.startsWith('@');
  sequence = click ? [action.slice(1)] : /^(Ctrl-|Shift-|Enter$|Esc$|Tab$)/.test(action)
    ? [action] : [...action].map(k => k === ' ' ? 'Space' : k);
  sequence.forEach(key => {
    const button = element('button', key);
    button.tabIndex = -1;
    button.onclick = () => { practice.focus({ preventScroll: true }); press(key); };
    $('#keys').append(button);
  });
  mark();
  $('#hint').textContent = click ? 'Click the control above to simulate this action.' :
    'Type the keys in order or click them here. Only this example changes.';
}

function mark() {
  [...$('#keys').children].forEach((button, i) => {
    button.className = i < offset ? 'typed' : i === offset ? 'current' : '';
  });
}
function press(key) {
  if (!sequence.length) return;
  if (key !== sequence[offset]) {
    $('#hint').textContent = 'Try “' + sequence[offset] + '” next. Capital letters use Shift.';
    return;
  }
  if (++offset === sequence.length) {
    offset = 0;
    step++;
    draw();
    practice.scrollIntoView({ block: 'nearest' });
  } else {
    mark();
    $('#hint').textContent = 'Next key   ' + sequence[offset];
  }
}

practice.onkeydown = e => {
  if (!sequence.length || e.metaKey || e.altKey || e.isComposing || ['Shift', 'Control', 'CapsLock'].includes(e.key)) return;
  if (e.key === 'Tab' && !sequence[offset].endsWith('Tab')) return;
  e.preventDefault();
  if (e.repeat) return;
  const key = e.ctrlKey ? 'Ctrl-' + e.key.toUpperCase() :
    e.key === 'Tab' && e.shiftKey ? 'Shift-Tab' : ({ Escape: 'Esc', ' ': 'Space' })[e.key] || e.key;
  press(key);
};
search.oninput = list;
search.onkeydown = e => {
  if (e.key === 'Enter') $('nav button')?.click();
  if (e.key === 'Escape') { search.value = ''; list(); practice.focus(); }
};
$('#reset').onclick = () => { step = offset = 0; draw(); practice.focus(); };
$('#back').onclick = () => openLesson(index - 1);
$('#next').onclick = () => {
  const next = index + 1 < lessons.length ? index + 1 : lessons.findIndex(l => !complete(l));
  if (lessons.every(complete) || next < 0) exit();
  else openLesson(next);
};
function exit() {
  if (bridge) bridge.postMessage('close');
  else { window.close(); location.href = './'; } // a tab opened by its address cannot be closed
}
$('#exit').onclick = exit;
openLesson(index);
