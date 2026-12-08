const fs = require('fs');
const T = require('/opt/trainwbrain/frontend/node_modules/@tabler/icons-react');
const tablerKeys = Object.keys(T);
const tablerSet = new Set(tablerKeys);

// All 98 icons used in the project
const allIcons = [
  'Activity','AlertCircle','AlertTriangle','ArrowLeft','ArrowRight','Award',
  'BarChart3','Bell','Brain',
  'Calculator','Calendar','CalendarClock','CalendarDays','CalendarPlus','Camera','Check','CheckCircle','CheckCircle2',
  'ChevronDown','ChevronLeft','ChevronRight','ChevronUp','Circle','CircleAlert','Clock','Clock3','CloudOff','CloudUpload','Coffee','Copy','CopyPlus',
  'Download','Dumbbell',
  'Eye','EyeOff',
  'FileText','Flame',
  'Globe','GripVertical',
  'Heart','History',
  'ImagePlus','Info',
  'KeyRound',
  'Layers','Link2','Loader2','Lock','LogOut',
  'Mail','MessageSquareText','Minus','Moon','MoreHorizontal',
  'NotebookPen',
  'Pause','PauseCircle','PenLine','Pencil','PencilLine','PieChart','Play','Plus',
  'Radio','RefreshCw','Rocket','RotateCcw','RotateCw','Route',
  'Save','Scale','Search','Send','Share2','ShieldAlert','ShieldCheck','Sparkles','Square',
  'Target','Ticket','Trash2','TrendingUp','TriangleAlert','Trophy',
  'Upload','User','UserCheck','UserCog','UserRound','Users',
  'Volume2',
  'Wand2','WandSparkles','Wifi','WifiOff',
  'X','XCircle',
  'Zap',
];

// Try to find the best Tabler equivalent for each
function findTabler(lucideName) {
  // Direct match with Icon prefix
  const iconName = 'Icon' + lucideName;
  if (tablerSet.has(iconName)) return iconName;
  
  // Try lowercase variants
  const lower = 'Icon' + lucideName.toLowerCase();
  if (tablerSet.has(lower)) return lower;
  
  // Try all possible Tabler names that contain the lucide name
  const candidates = tablerKeys.filter(k => {
    const tName = k.replace(/^Icon/i, '').toLowerCase();
    const lName = lucideName.toLowerCase();
    return tName === lName || tName.includes(lName) || lName.includes(tName);
  });
  
  return candidates.length > 0 ? candidates.slice(0, 3).join(' | ') : 'MISSING';
}

// Known special mappings (where direct IconXxx doesn't exist)
const known = {
  BarChart3: 'IconChartBar',
  CalendarDays: 'IconCalendarWeek',
  CheckCircle: 'IconCircleCheck',
  CheckCircle2: 'IconCircleCheckFilled',
  CircleAlert: 'IconAlertCircle',
  Clock3: 'IconClockHour3',
  CloudOff: 'IconCloudOff',
  CloudUpload: 'IconCloudUpload',
  CopyPlus: 'IconCopyPlus',
  History: 'IconHistory',
  ImagePlus: 'IconImagePlus',
  KeyRound: 'IconKey',
  Layers: 'IconLayers',
  Link2: 'IconLink',
  Loader2: 'IconLoader2',
  LogOut: 'IconLogout',
  MessageSquareText: 'IconMessageSquareText',
  MoreHorizontal: 'IconDots',
  NotebookPen: 'IconNotebook',
  Pause: 'IconPlayerPause',
  PauseCircle: 'IconPlayerPause',
  PenLine: 'IconPencil',
  PencilLine: 'IconPencilLine',
  PieChart: 'IconChartPie',
  Play: 'IconPlayerPlay',
  RefreshCw: 'IconRefresh',
  Rocket: 'IconRocket',
  RotateCcw: 'IconRotateClockwise',  // Tabler doesn't have CCW, CW is closest
  RotateCw: 'IconRotateClockwise',
  Save: 'IconSave',
  Share2: 'IconShare2',
  ShieldAlert: 'IconShieldAlert',
  Sparkles: 'IconSparkles',
  Ticket: 'IconTicket',
  Trash2: 'IconTrash',
  TriangleAlert: 'IconAlertTriangle',
  Upload: 'IconUpload',
  UserRound: 'IconUserCircle',
  Volume2: 'IconVolume2',
  Wand2: 'IconWand',
  WandSparkles: 'IconWand',
  XCircle: 'IconCircleX',
  Zap: 'IconBolt',
  Heart: 'IconHeart',
  Moon: 'IconMoon',
  Dots: 'IconDots',
  FileText: 'IconFileText',
  Mail: 'IconMail',
  CalendarClock: 'IconCalendarClock',
  CalendarPlus: 'IconCalendarPlus',
  Camera: 'IconCamera',
  Copy: 'IconCopy',
  Flame: 'IconFlame',
  Globe: 'IconGlobe',
  Info: 'IconInfoCircle',
};

// Output mapping
console.log('// AUTO-GENERATED LUCIDE -> TABLER MAPPING');
console.log('const L2T = {');
for (const name of allIcons) {
  const mapping = known[name] || 'Icon' + name;
  const exists = tablerSet.has(mapping) ? '' : ' // NOT FOUND in Tabler!';
  console.log(`  ${name}: "${mapping}",${exists}`);
}
console.log('};');