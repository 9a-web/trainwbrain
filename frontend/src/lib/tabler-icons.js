/**
 * Tabler Icons — единая точка импорта.
 *
 * ВАЖНО: каждый export const — изолированное выражение с IIFE,
 * чтобы webpack/Terser не склеивал соседние экспорты в comma operator.
 */
import React, { forwardRef } from "react";

function mk(Component, name) {
  if (!Component) {
    return forwardRef(function Blank() { return React.createElement("span"); });
  }
  // Component — либо Tabler (есть .render), либо lucide (forwardRef)
  return forwardRef(function (props, ref) {
    const p = props || {};
    const d = {};
    for (const k of Object.keys(p)) d[k === "strokeWidth" ? "stroke" : k] = p[k];
    if (Component.render) return Component.render(d, ref);
    return React.createElement(Component, { ...d, ref });
  });
}

/* eslint-disable no-unused-vars */

import { 
  IconActivity as Src$Activity,
  IconAlertCircle as Src$AlertCircle,
  IconAlertTriangle as Src$AlertTriangle,
  IconArrowDown as Src$ArrowDown,
  IconArrowLeft as Src$ArrowLeft,
  IconArrowRight as Src$ArrowRight,
  IconArrowUp as Src$ArrowUp,
  IconAward as Src$Award,
  IconBell as Src$Bell,
  IconBolt as Src$Zap,
  IconBrain as Src$Brain,
  IconCalculator as Src$Calculator,
  IconCalendar as Src$Calendar,
  IconCalendarClock as Src$CalendarClock,
  IconCalendarPlus as Src$CalendarPlus,
  IconCalendarWeek as Src$CalendarDays,
  IconCamera as Src$Camera,
  IconChartBar as Src$BarChart3,
  IconCheck as Src$Check,
  IconChevronDown as Src$ChevronDown,
  IconChevronLeft as Src$ChevronLeft,
  IconChevronRight as Src$ChevronRight,
  IconChevronUp as Src$ChevronUp,
  IconCircle as Src$Circle,
  IconCircleCheck as Src$CheckCircle,
  IconCircleCheckFilled as Src$CheckCircle2,
  IconCircleX as Src$XCircle,
  IconClock as Src$Clock,
  IconClockHour3 as Src$Clock3,
  IconCloudOff as Src$CloudOff,
  IconCloudUpload as Src$CloudUpload,
  IconCoffee as Src$Coffee,
  IconCopy as Src$Copy,
  IconCopyPlus as Src$CopyPlus,
  IconDeviceFloppy as Src$Save,
  IconDots as Src$MoreHorizontal,
  IconDownload as Src$Download,
  IconDumbbell as Src$Dumbbell,
  IconEye as Src$Eye,
  IconEyeOff as Src$EyeOff,
  IconFileText as Src$FileText,
  IconFlame as Src$Flame,
  IconGlobe as Src$Globe,
  IconHome as Src$Home,
  IconGripVertical as Src$GripVertical,
  IconHeart as Src$Heart,
  IconHistory as Src$History,
  IconInfoCircle as Src$Info,
  IconLink as Src$Link2,
  IconLoader2 as Src$Loader2,
  IconLock as Src$Lock,
  IconLogout as Src$LogOut,
  IconMail as Src$Mail,
  IconMinus as Src$Minus,
  IconMoon as Src$Moon,
  IconNotebook as Src$NotebookPen,
  IconPencil as Src$PenLine,
  IconPencil as Src$Pencil,
  IconPlayerPause as Src$Pause,
  IconPlayerPlay as Src$Play,
  IconPlus as Src$Plus,
  IconRadio as Src$Radio,
  IconRefresh as Src$RefreshCw,
  IconRocket as Src$Rocket,
  IconRotateClockwise as Src$RotateCw,
  IconRoute as Src$Route,
  IconScale as Src$Scale,
  IconSearch as Src$Search,
  IconSend as Src$Send,
  IconShare2 as Src$Share2,
  IconShieldCheck as Src$ShieldCheck,
  IconSparkles as Src$Sparkles,
  IconSquare as Src$Square,
  IconTarget as Src$Target,
  IconTicket as Src$Ticket,
  IconTrash as Src$Trash2,
  IconTrendingUp as Src$TrendingUp,
  IconTrophy as Src$Trophy,
  IconUpload as Src$Upload,
  IconUser as Src$User,
  IconUserCheck as Src$UserCheck,
  IconUserCog as Src$UserCog,
  IconUserCircle as Src$UserRound,
  IconUsers as Src$Users,
  IconVolume as Src$Volume,
  IconVolume2 as Src$Volume2,
  IconWand as Src$Wand2,
  IconWifi as Src$Wifi,
  IconWifiOff as Src$WifiOff,
  IconUnlink as Src$Unlink,
  IconX as Src$X,
  IconAlertCircle as Src$AlertCircle$dupe,
  IconAlertTriangle as Src$TriangleAlert,
} from "@tabler/icons-react";

import {
  ImagePlus as Luc$ImagePlus,
  KeyRound as Luc$KeyRound,
  Layers as Luc$Layers,
  MessageSquareText as Luc$MessageSquareText,
  PauseCircle as Luc$PauseCircle,
  PencilLine as Luc$PencilLine,
  PieChart as Luc$PieChart,
  RotateCcw as Luc$RotateCcw,
  ShieldAlert as Luc$ShieldAlert,
  WandSparkles as Luc$WandSparkles,
} from "lucide-react";

export const Activity        = mk(Src$Activity, "Activity");
export const AlertCircle     = mk(Src$AlertCircle, "AlertCircle");
export const AlertTriangle   = mk(Src$AlertTriangle, "AlertTriangle");
export const ArrowDown       = mk(Src$ArrowDown, "ArrowDown");
export const ArrowLeft       = mk(Src$ArrowLeft, "ArrowLeft");
export const ArrowRight      = mk(Src$ArrowRight, "ArrowRight");
export const ArrowUp         = mk(Src$ArrowUp, "ArrowUp");
export const Award           = mk(Src$Award, "Award");
export const BarChart3       = mk(Src$BarChart3, "BarChart3");
export const Bell            = mk(Src$Bell, "Bell");
export const Brain           = mk(Src$Brain, "Brain");
export const Calculator      = mk(Src$Calculator, "Calculator");
export const Calendar        = mk(Src$Calendar, "Calendar");
export const CalendarClock   = mk(Src$CalendarClock, "CalendarClock");
export const CalendarDays    = mk(Src$CalendarDays, "CalendarDays");
export const CalendarPlus    = mk(Src$CalendarPlus, "CalendarPlus");
export const Camera          = mk(Src$Camera, "Camera");
export const Check           = mk(Src$Check, "Check");
export const CheckCircle     = mk(Src$CheckCircle, "CheckCircle");
export const CheckCircle2    = mk(Src$CheckCircle2, "CheckCircle2");
export const ChevronDown     = mk(Src$ChevronDown, "ChevronDown");
export const ChevronLeft     = mk(Src$ChevronLeft, "ChevronLeft");
export const ChevronRight    = mk(Src$ChevronRight, "ChevronRight");
export const ChevronUp       = mk(Src$ChevronUp, "ChevronUp");
export const Circle          = mk(Src$Circle, "Circle");
export const CircleAlert     = mk(Src$AlertCircle$dupe, "CircleAlert");
export const Clock           = mk(Src$Clock, "Clock");
export const Clock3          = mk(Src$Clock3, "Clock3");
export const CloudOff        = mk(Src$CloudOff, "CloudOff");
export const CloudUpload     = mk(Src$CloudUpload, "CloudUpload");
export const Coffee          = mk(Src$Coffee, "Coffee");
export const Copy            = mk(Src$Copy, "Copy");
export const CopyPlus        = mk(Src$CopyPlus, "CopyPlus");
export const Download        = mk(Src$Download, "Download");
export const Dumbbell        = mk(Src$Dumbbell, "Dumbbell");
export const Eye             = mk(Src$Eye, "Eye");
export const EyeOff          = mk(Src$EyeOff, "EyeOff");
export const FileText        = mk(Src$FileText, "FileText");
export const Flame           = mk(Src$Flame, "Flame");
export const Globe           = mk(Src$Globe, "Globe");
export const Home            = mk(Src$Home, "Home");
export const GripVertical    = mk(Src$GripVertical, "GripVertical");
export const Heart           = mk(Src$Heart, "Heart");
export const History         = mk(Src$History, "History");
export const ImagePlus       = mk(Luc$ImagePlus, "ImagePlus");
export const Info            = mk(Src$Info, "Info");
export const KeyRound        = mk(Luc$KeyRound, "KeyRound");
export const Layers          = mk(Luc$Layers, "Layers");
export const Link2           = mk(Src$Link2, "Link2");
export const Loader2         = mk(Src$Loader2, "Loader2");
export const Lock            = mk(Src$Lock, "Lock");
export const LogOut          = mk(Src$LogOut, "LogOut");
export const Mail            = mk(Src$Mail, "Mail");
export const MessageSquareText = mk(Luc$MessageSquareText, "MessageSquareText");
export const Minus           = mk(Src$Minus, "Minus");
export const Moon            = mk(Src$Moon, "Moon");
export const MoreHorizontal  = mk(Src$MoreHorizontal, "MoreHorizontal");
export const NotebookPen     = mk(Src$NotebookPen, "NotebookPen");
export const Pause           = mk(Src$Pause, "Pause");
export const PauseCircle     = mk(Luc$PauseCircle, "PauseCircle");
export const PenLine         = mk(Src$PenLine, "PenLine");
export const Pencil          = mk(Src$Pencil, "Pencil");
export const PencilLine      = mk(Luc$PencilLine, "PencilLine");
export const PieChart        = mk(Luc$PieChart, "PieChart");
export const Play            = mk(Src$Play, "Play");
export const Plus            = mk(Src$Plus, "Plus");
export const Radio           = mk(Src$Radio, "Radio");
export const RefreshCw       = mk(Src$RefreshCw, "RefreshCw");
export const Rocket          = mk(Src$Rocket, "Rocket");
export const RotateCcw       = mk(Luc$RotateCcw, "RotateCcw");
export const RotateCw        = mk(Src$RotateCw, "RotateCw");
export const Route           = mk(Src$Route, "Route");
export const Save            = mk(Src$Save, "Save");
export const Scale           = mk(Src$Scale, "Scale");
export const Search          = mk(Src$Search, "Search");
export const Send            = mk(Src$Send, "Send");
export const Share2          = mk(Src$Share2, "Share2");
export const ShieldAlert     = mk(Luc$ShieldAlert, "ShieldAlert");
export const ShieldCheck     = mk(Src$ShieldCheck, "ShieldCheck");
export const Sparkles        = mk(Src$Sparkles, "Sparkles");
export const Square          = mk(Src$Square, "Square");
export const Target          = mk(Src$Target, "Target");
export const Ticket          = mk(Src$Ticket, "Ticket");
export const Trash2          = mk(Src$Trash2, "Trash2");
export const TrendingUp      = mk(Src$TrendingUp, "TrendingUp");
export const TriangleAlert   = mk(Src$TriangleAlert, "TriangleAlert");
export const Trophy          = mk(Src$Trophy, "Trophy");
export const Upload          = mk(Src$Upload, "Upload");
export const Unlink          = mk(Src$Unlink, "Unlink");
export const User            = mk(Src$User, "User");
export const UserCheck       = mk(Src$UserCheck, "UserCheck");
export const UserCog         = mk(Src$UserCog, "UserCog");
export const UserRound       = mk(Src$UserRound, "UserRound");
export const Users           = mk(Src$Users, "Users");
export const Volume          = mk(Src$Volume, "Volume");
export const Volume2         = mk(Src$Volume2, "Volume2");
export const Wand2           = mk(Src$Wand2, "Wand2");
export const WandSparkles    = mk(Luc$WandSparkles, "WandSparkles");
export const Wifi            = mk(Src$Wifi, "Wifi");
export const WifiOff         = mk(Src$WifiOff, "WifiOff");
export const X               = mk(Src$X, "X");
export const XCircle         = mk(Src$XCircle, "XCircle");
export const Zap             = mk(Src$Zap, "Zap");
