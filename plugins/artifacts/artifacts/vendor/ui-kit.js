// The components a React artifact imports as `@/components/ui/<name>` (render.js maps every such
// import here), with the props and Tailwind classes of the shadcn/ui components they stand in for:
// card, button, badge, input, textarea, label, alert, tabs, separator, progress, switch, checkbox,
// slider, select, table, avatar, skeleton, scroll-area and accordion. Also `cn` (`@/lib/utils`).
// Plain ES module over window.React: no build step, ASCII only.
const R = window.React;
const h = R.createElement;

export function cn(...parts) {
  const out = [];
  const add = (p) => {
    if (!p) return;
    if (typeof p === 'string' || typeof p === 'number') out.push(String(p));
    else if (Array.isArray(p)) p.forEach(add);
    else if (typeof p === 'object') for (const k of Object.keys(p)) if (p[k]) out.push(k);
  };
  parts.forEach(add);
  return out.join(' ');
}

const el = (tag, base, name) => {
  const C = R.forwardRef(function C({className, ...props}, ref) { return h(tag, {ref, className: cn(base, className), ...props}); });
  C.displayName = name;
  return C;
};

export const Card = el('div', 'rounded-xl border border-gray-200 bg-white text-gray-950 shadow-sm dark:border-gray-800 dark:bg-gray-950 dark:text-gray-50', 'Card');
export const CardHeader = el('div', 'flex flex-col gap-1.5 p-6', 'CardHeader');
export const CardTitle = el('h3', 'text-lg font-semibold leading-none tracking-tight', 'CardTitle');
export const CardDescription = el('p', 'text-sm text-gray-500 dark:text-gray-400', 'CardDescription');
export const CardContent = el('div', 'p-6 pt-0', 'CardContent');
export const CardFooter = el('div', 'flex items-center p-6 pt-0', 'CardFooter');

const BUTTON = {
  default: 'bg-gray-900 text-white hover:bg-gray-800 dark:bg-gray-50 dark:text-gray-900 dark:hover:bg-gray-200',
  destructive: 'bg-red-600 text-white hover:bg-red-700',
  outline: 'border border-gray-200 bg-white hover:bg-gray-100 dark:border-gray-800 dark:bg-gray-950 dark:hover:bg-gray-800',
  secondary: 'bg-gray-100 text-gray-900 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-50 dark:hover:bg-gray-700',
  ghost: 'hover:bg-gray-100 dark:hover:bg-gray-800',
  link: 'text-gray-900 underline-offset-4 hover:underline dark:text-gray-50',
};
const SIZE = {default: 'h-10 px-4 py-2', sm: 'h-9 rounded-md px-3', lg: 'h-11 rounded-md px-8', icon: 'h-10 w-10'};
export const buttonVariants = ({variant = 'default', size = 'default', className} = {}) => cn('inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', BUTTON[variant] || BUTTON.default, SIZE[size] || SIZE.default, className);
export const Button = R.forwardRef(function Button({className, variant, size, asChild, type, ...props}, ref) {
  return h('button', {ref, type: type || 'button', className: buttonVariants({variant, size, className}), ...props});
});

const BADGE = {
  default: 'border-transparent bg-gray-900 text-white dark:bg-gray-50 dark:text-gray-900',
  secondary: 'border-transparent bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-50',
  destructive: 'border-transparent bg-red-600 text-white',
  outline: 'text-gray-950 dark:text-gray-50',
};
export function Badge({className, variant = 'default', ...props}) {
  return h('span', {className: cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold', BADGE[variant] || BADGE.default, className), ...props});
}

const FIELD = 'flex w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-base placeholder:text-gray-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:border-gray-800 dark:bg-gray-950';
export const Input = R.forwardRef(function Input({className, type, ...props}, ref) { return h('input', {ref, type: type || 'text', className: cn(FIELD, 'h-10', className), ...props}); });
export const Textarea = R.forwardRef(function Textarea({className, ...props}, ref) { return h('textarea', {ref, className: cn(FIELD, 'min-h-[80px]', className), ...props}); });
export const Label = el('label', 'text-sm font-medium leading-none', 'Label');

export function Alert({className, variant = 'default', ...props}) {
  return h('div', {role: 'alert', className: cn('relative w-full rounded-lg border p-4', variant === 'destructive' ? 'border-red-500/50 text-red-600' : 'border-gray-200 bg-white text-gray-950 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-50', className), ...props});
}
export const AlertTitle = el('h5', 'mb-1 font-medium leading-none tracking-tight', 'AlertTitle');
export const AlertDescription = el('div', 'text-sm opacity-90', 'AlertDescription');

const TabsContext = R.createContext(null);
export function Tabs({value, defaultValue, onValueChange, className, children, ...props}) {
  const [own, setOwn] = R.useState(defaultValue);
  const current = value !== undefined ? value : own;
  const set = (v) => { if (value === undefined) setOwn(v); if (onValueChange) onValueChange(v); };
  return h(TabsContext.Provider, {value: {value: current, set}}, h('div', {className, ...props}, children));
}
export const TabsList = el('div', 'inline-flex h-10 items-center justify-center rounded-md bg-gray-100 p-1 text-gray-500 dark:bg-gray-800 dark:text-gray-400', 'TabsList');
export function TabsTrigger({value, className, ...props}) {
  const t = R.useContext(TabsContext);
  const on = t && t.value === value;
  return h('button', {type: 'button', role: 'tab', 'aria-selected': on, 'data-state': on ? 'active' : 'inactive', onClick: () => t && t.set(value),
    className: cn('inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-all', on ? 'bg-white text-gray-950 shadow-sm dark:bg-gray-950 dark:text-gray-50' : '', className), ...props});
}
export function TabsContent({value, className, ...props}) {
  const t = R.useContext(TabsContext);
  if (!t || t.value !== value) return null;
  return h('div', {role: 'tabpanel', className: cn('mt-2', className), ...props});
}

export function Separator({className, orientation = 'horizontal', ...props}) {
  return h('div', {role: 'separator', className: cn('shrink-0 bg-gray-200 dark:bg-gray-800', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className), ...props});
}
export function Progress({className, value = 0, ...props}) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return h('div', {role: 'progressbar', 'aria-valuenow': v, 'aria-valuemin': 0, 'aria-valuemax': 100, className: cn('relative h-4 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800', className), ...props},
    h('div', {className: 'h-full bg-gray-900 transition-all dark:bg-gray-50', style: {width: v + '%'}}));
}
export function Switch({checked, defaultChecked, onCheckedChange, className, disabled, ...props}) {
  const [own, setOwn] = R.useState(Boolean(defaultChecked));
  const on = checked !== undefined ? Boolean(checked) : own;
  return h('button', {type: 'button', role: 'switch', 'aria-checked': on, disabled, 'data-state': on ? 'checked' : 'unchecked',
    onClick: () => { if (checked === undefined) setOwn(!on); if (onCheckedChange) onCheckedChange(!on); },
    className: cn('inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors disabled:opacity-50', on ? 'bg-gray-900 dark:bg-gray-50' : 'bg-gray-200 dark:bg-gray-700', className), ...props},
    h('span', {className: cn('block h-5 w-5 rounded-full bg-white shadow transition-transform dark:bg-gray-950', on ? 'translate-x-5' : 'translate-x-0')}));
}
export function Checkbox({checked, defaultChecked, onCheckedChange, className, ...props}) {
  const [own, setOwn] = R.useState(Boolean(defaultChecked));
  const on = checked !== undefined ? Boolean(checked) : own;
  return h('input', {type: 'checkbox', checked: on, onChange: (e) => { if (checked === undefined) setOwn(e.target.checked); if (onCheckedChange) onCheckedChange(e.target.checked); },
    className: cn('h-4 w-4 shrink-0 rounded-sm border border-gray-900 accent-gray-900', className), ...props});
}
export function Slider({value, defaultValue, onValueChange, min = 0, max = 100, step = 1, className, ...props}) {
  const [own, setOwn] = R.useState(defaultValue ? defaultValue[0] : min);
  const v = value !== undefined ? value[0] : own;
  return h('input', {type: 'range', min, max, step, value: v, onChange: (e) => { const n = Number(e.target.value); if (value === undefined) setOwn(n); if (onValueChange) onValueChange([n]); },
    className: cn('w-full accent-gray-900', className), ...props});
}

const SelectContext = R.createContext(null);
export function Select({value, defaultValue, onValueChange, children}) {
  const [own, setOwn] = R.useState(defaultValue);
  const [open, setOpen] = R.useState(false);
  const labels = R.useRef({});
  const [, tick] = R.useState(0);
  const current = value !== undefined ? value : own;
  const set = (v) => { if (value === undefined) setOwn(v); if (onValueChange) onValueChange(v); setOpen(false); };
  const label = (v, text) => { if (labels.current[v] !== text) { labels.current[v] = text; tick((n) => n + 1); } };
  return h(SelectContext.Provider, {value: {value: current, set, open, setOpen, labels: labels.current, label}}, h('div', {className: 'relative inline-block w-full'}, children));
}
export function SelectTrigger({className, children, ...props}) {
  const s = R.useContext(SelectContext);
  return h('button', {type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': s.open, onClick: () => s.setOpen(!s.open),
    className: cn(FIELD, 'h-10 items-center justify-between', className), ...props}, children, h('span', {'aria-hidden': true, className: 'ml-2 opacity-50'}, '\u25be'));
}
export function SelectValue({placeholder}) {
  const s = R.useContext(SelectContext);
  const text = s.value !== undefined && s.value !== null ? (s.labels[s.value] ?? String(s.value)) : null;
  return h('span', {className: text ? '' : 'text-gray-400'}, text ?? placeholder ?? '');
}
export function SelectContent({className, children}) {
  const s = R.useContext(SelectContext);
  return h('div', {role: 'listbox', className: cn('absolute left-0 right-0 z-50 mt-1 max-h-72 overflow-auto rounded-md border border-gray-200 bg-white p-1 text-gray-950 shadow-md dark:border-gray-800 dark:bg-gray-950 dark:text-gray-50', s.open ? '' : 'hidden', className)}, children);
}
function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return node.props ? textOf(node.props.children) : '';
}
export function SelectItem({value, className, children}) {
  const s = R.useContext(SelectContext);
  const text = textOf(children);
  R.useEffect(() => { s.label(value, text); }, [value, text]);
  const on = s.value === value;
  return h('button', {type: 'button', role: 'option', 'aria-selected': on, onClick: () => s.set(value),
    className: cn('flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800', on ? 'font-semibold' : '', className)}, children);
}
export const SelectGroup = el('div', '', 'SelectGroup');
export const SelectLabel = el('div', 'px-2 py-1.5 text-sm font-semibold', 'SelectLabel');

export const Table = R.forwardRef(function Table({className, ...props}, ref) { return h('div', {className: 'relative w-full overflow-auto'}, h('table', {ref, className: cn('w-full caption-bottom text-sm', className), ...props})); });
export const TableHeader = el('thead', '[&_tr]:border-b', 'TableHeader');
export const TableBody = el('tbody', '[&_tr:last-child]:border-0', 'TableBody');
export const TableFooter = el('tfoot', 'border-t bg-gray-50 font-medium dark:bg-gray-900', 'TableFooter');
export const TableRow = el('tr', 'border-b border-gray-200 transition-colors hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-900', 'TableRow');
export const TableHead = el('th', 'h-12 px-4 text-left align-middle font-medium text-gray-500 dark:text-gray-400', 'TableHead');
export const TableCell = el('td', 'p-4 align-middle', 'TableCell');
export const TableCaption = el('caption', 'mt-4 text-sm text-gray-500', 'TableCaption');

export const Avatar = el('span', 'relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full', 'Avatar');
export const AvatarImage = el('img', 'aspect-square h-full w-full', 'AvatarImage');
export const AvatarFallback = el('span', 'flex h-full w-full items-center justify-center rounded-full bg-gray-100 dark:bg-gray-800', 'AvatarFallback');
export const Skeleton = el('div', 'animate-pulse rounded-md bg-gray-100 dark:bg-gray-800', 'Skeleton');
export const ScrollArea = el('div', 'relative overflow-auto', 'ScrollArea');

const AccordionContext = R.createContext(null);
const ItemContext = R.createContext(null);
export function Accordion({type = 'single', collapsible, defaultValue, className, children, ...props}) {
  const [open, setOpen] = R.useState(() => new Set(Array.isArray(defaultValue) ? defaultValue : defaultValue ? [defaultValue] : []));
  const toggle = (v) => setOpen((now) => { const next = new Set(type === 'multiple' ? now : []); if (now.has(v)) next.delete(v); else next.add(v); return next; });
  return h(AccordionContext.Provider, {value: {open, toggle}}, h('div', {className, ...props}, children));
}
export function AccordionItem({value, className, ...props}) { return h(ItemContext.Provider, {value}, h('div', {className: cn('border-b border-gray-200 dark:border-gray-800', className), ...props})); }
export function AccordionTrigger({className, children, ...props}) {
  const a = R.useContext(AccordionContext);
  const v = R.useContext(ItemContext);
  const on = a.open.has(v);
  return h('button', {type: 'button', 'aria-expanded': on, onClick: () => a.toggle(v), className: cn('flex w-full items-center justify-between py-4 text-left font-medium hover:underline', className), ...props},
    children, h('span', {'aria-hidden': true, className: cn('transition-transform', on ? 'rotate-180' : '')}, '\u25be'));
}
export function AccordionContent({className, ...props}) {
  const a = R.useContext(AccordionContext);
  const v = R.useContext(ItemContext);
  return a.open.has(v) ? h('div', {className: cn('pb-4 text-sm', className), ...props}) : null;
}
