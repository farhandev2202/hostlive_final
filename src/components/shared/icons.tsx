import type { CSSProperties } from 'react';

type IconProps = {
  className?: string;
  style?: CSSProperties;
  'aria-hidden'?: boolean | 'true' | 'false';
};

const BOXICON_CLASS: Record<string, string> = {
  AlertCircle: 'bx-error-circle',
  AlertTriangle: 'bx-error',
  Archive: 'bx-archive',
  ArrowLeft: 'bx-left-arrow-alt',
  ArrowRight: 'bx-right-arrow-alt',
  ArrowUpRight: 'bx-link-external',
  BadgeCheck: 'bx-badge-check',
  BarChart3: 'bx-bar-chart-alt-2',
  Building2: 'bx-buildings',
  CalendarDays: 'bx-calendar',
  CalendarPlus: 'bx-calendar-plus',
  CheckCircle2: 'bx-check-circle',
  ChevronLeft: 'bx-chevron-left',
  ChevronRight: 'bx-chevron-right',
  CircleCheck: 'bx-check-circle',
  Clock3: 'bx-time-five',
  Eye: 'bx-show',
  FileSpreadsheet: 'bx-spreadsheet',
  FileText: 'bx-file',
  History: 'bx-history',
  House: 'bx-home-alt',
  Info: 'bx-info-circle',
  LayoutDashboard: 'bx-grid-alt',
  Link2: 'bx-link',
  ListFilter: 'bx-filter-alt',
  Loader2: 'bx-loader-alt',
  Lock: 'bx-lock-alt',
  LogIn: 'bx-log-in',
  LogOut: 'bx-log-out',
  Menu: 'bx-menu',
  Package: 'bx-package',
  Pencil: 'bx-edit-alt',
  Play: 'bx-play',
  Printer: 'bx-printer',
  Plus: 'bx-plus',
  Radio: 'bx-broadcast',
  RefreshCw: 'bx-refresh',
  Save: 'bx-save',
  Search: 'bx-search',
  Settings: 'bx-cog',
  Settings2: 'bx-slider-alt',
  ShieldAlert: 'bx-shield-alt-2',
  ShieldCheck: 'bx-shield-quarter',
  ShoppingBag: 'bx-shopping-bag',
  Smartphone: 'bx-mobile-alt',
  Sparkles: 'bx-star',
  Square: 'bx-stop',
  Target: 'bx-target-lock',
  Trash2: 'bx-trash',
  Unlock: 'bx-lock-open-alt',
  Upload: 'bx-upload',
  UserPlus: 'bx-user-plus',
  UserRound: 'bx-user',
  Users: 'bx-group',
  Wallet: 'bx-wallet',
  X: 'bx-x',
  XCircle: 'bx-x-circle',
};

function IconBase({ icon, className = '', style, ...rest }: IconProps & { icon: string }) {
  const glyph = BOXICON_CLASS[icon] ?? 'bx-circle';
  const cleaned = className
    .replace(/\b(?:h|w|min-h|min-w|max-h|max-w)-\d+(?:\.\d+)?\b/g, '')
    .replace(/\b(?:fill-current|shrink-0)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const extra = icon === 'Loader2' ? 'bx-spin' : '';
  return <i aria-hidden={rest['aria-hidden'] ?? true} className={`bx ${glyph} ${extra} ${cleaned}`.trim()} style={style} />;
}

function make(name: keyof typeof BOXICON_CLASS) {
  function Icon(props: IconProps) {
    return <IconBase icon={name} {...props} />;
  }
  Icon.displayName = name;
  return Icon;
}

export const AlertCircle = make('AlertCircle');
export const AlertTriangle = make('AlertTriangle');
export const Archive = make('Archive');
export const ArrowLeft = make('ArrowLeft');
export const ArrowRight = make('ArrowRight');
export const ArrowUpRight = make('ArrowUpRight');
export const BadgeCheck = make('BadgeCheck');
export const BarChart3 = make('BarChart3');
export const Building2 = make('Building2');
export const CalendarDays = make('CalendarDays');
export const CalendarPlus = make('CalendarPlus');
export const CheckCircle2 = make('CheckCircle2');
export const ChevronLeft = make('ChevronLeft');
export const ChevronRight = make('ChevronRight');
export const CircleCheck = make('CircleCheck');
export const Clock3 = make('Clock3');
export const Eye = make('Eye');
export const FileSpreadsheet = make('FileSpreadsheet');
export const FileText = make('FileText');
export const History = make('History');
export const House = make('House');
export const Info = make('Info');
export const LayoutDashboard = make('LayoutDashboard');
export const Link2 = make('Link2');
export const ListFilter = make('ListFilter');
export const Loader2 = make('Loader2');
export const Lock = make('Lock');
export const LogIn = make('LogIn');
export const LogOut = make('LogOut');
export const Menu = make('Menu');
export const Package = make('Package');
export const Pencil = make('Pencil');
export const Play = make('Play');
export const Printer = make('Printer');
export const Plus = make('Plus');
export const Radio = make('Radio');
export const RefreshCw = make('RefreshCw');
export const Save = make('Save');
export const Search = make('Search');
export const Settings = make('Settings');
export const Settings2 = make('Settings2');
export const ShieldAlert = make('ShieldAlert');
export const ShieldCheck = make('ShieldCheck');
export const ShoppingBag = make('ShoppingBag');
export const Smartphone = make('Smartphone');
export const Sparkles = make('Sparkles');
export const Square = make('Square');
export const Target = make('Target');
export const Trash2 = make('Trash2');
export const Unlock = make('Unlock');
export const Upload = make('Upload');
export const UserPlus = make('UserPlus');
export const UserRound = make('UserRound');
export const Users = make('Users');
export const Wallet = make('Wallet');
export const X = make('X');
export const XCircle = make('XCircle');
