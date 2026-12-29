import {
  BarChart3,
  Check,
  ChevronsUpDown,
  FileStack,
  FlaskConical,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Share2,
  Sun,
  Trash2,
  Users,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router";
import { useConversations, useMeta, useWorkspaceMutations } from "../api/queries";
import type { Conversation } from "../api/types";
import { useAuth } from "../features/auth/AuthProvider";
import { ShareDialog } from "../features/chat/ChatPage";
import { cn, timeAgo } from "../lib/format";
import { useTheme } from "../lib/theme";
import { useWorkspace } from "../lib/workspace";
import { useToast } from "./toast";
import { Badge, Button, Dialog, MenuItem, Popover, Skeleton, Tooltip } from "./ui";

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 font-serif text-[16px] font-bold text-white shadow-sm shadow-brand-600/30">
        F<span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-white dark:ring-zinc-950" />
      </div>
      {!compact && <span className="font-serif text-[17px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Footnote</span>}
    </div>
  );
}

export function DemoBadge() {
  const meta = useMeta();
  if (!meta.data?.demo_mode) return null;
  return (
    <Tooltip
      content={
        <>
          Demo mode: answers come from a deterministic, extractive mock - not Claude. Retrieval, citations and tools are real.
          Set ANTHROPIC_API_KEY for real answers.
        </>
      }
    >
      <span data-testid="demo-badge" tabIndex={0}>
        <Badge tone="amber" className="cursor-help">
          <FlaskConical className="h-3 w-3" /> Demo mode
        </Badge>
      </span>
    </Tooltip>
  );
}

function WorkspaceSwitcher() {
  const { me, workspace, setWorkspaceId } = useWorkspace();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-zinc-900 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
          {workspace.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">{workspace.name}</span>
          <span className="block text-[11px] text-zinc-500 capitalize">{workspace.role}</span>
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 text-zinc-400" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-full">
        <div className="px-2.5 py-1.5 text-[11px] font-medium tracking-wide text-zinc-400 uppercase">Workspaces</div>
        {me.workspaces.map((w) => (
          <MenuItem
            key={w.id}
            onClick={() => {
              setWorkspaceId(w.id);
              setOpen(false);
            }}
          >
            <span className="flex-1 truncate">{w.name}</span>
            {w.id === workspace.id && <Check className="h-3.5 w-3.5 text-brand-600" />}
          </MenuItem>
        ))}
      </Popover>
    </div>
  );
}

function ConversationItem({
  conv,
  active,
  onShare,
  onNavigate,
}: {
  conv: Conversation;
  active: boolean;
  onShare: () => void;
  onNavigate?: () => void;
}) {
  const { workspace } = useWorkspace();
  const m = useWorkspaceMutations(workspace.id);
  const navigate = useNavigate();
  const toast = useToast();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(conv.title);
  const [confirm, setConfirm] = useState(false);

  async function save() {
    setEditing(false);
    const next = title.trim();
    if (next && next !== conv.title) await m.renameConversation.mutateAsync({ id: conv.id, title: next });
  }

  return (
    <div className={cn("group relative rounded-lg", active ? "bg-white shadow-xs ring-1 ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-700" : "hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60")}>
      {editing ? (
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") {
              setTitle(conv.title);
              setEditing(false);
            }
          }}
          className="w-full rounded-lg bg-white px-2.5 py-1.5 text-[13px] ring-2 ring-brand-400 outline-none dark:bg-zinc-900"
          aria-label="Conversation title"
        />
      ) : (
        <button
          onClick={() => {
            navigate(`/chat/${conv.id}`);
            onNavigate?.();
          }} className="flex w-full cursor-pointer flex-col px-2.5 py-1.5 pr-8 text-left">
          <span className={cn("truncate text-[13px]", active ? "font-medium text-zinc-900 dark:text-zinc-50" : "text-zinc-700 dark:text-zinc-300")}>
            {conv.title}
          </span>
          <span className="text-[11px] text-zinc-400">
            {timeAgo(conv.updated_at)}
            {conv.share_token && " · shared"}
          </span>
        </button>
      )}
      {!editing && (
        <button
          onClick={() => setMenu((o) => !o)}
          className="absolute top-1.5 right-1 rounded-md p-1 text-zinc-400 opacity-0 group-hover:opacity-100 hover:bg-zinc-200 hover:text-zinc-700 focus:opacity-100 dark:hover:bg-zinc-700"
          aria-label="Conversation actions"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      )}
      <Popover open={menu} onClose={() => setMenu(false)} align="right" className="top-7 w-44">
        <MenuItem icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => { setMenu(false); setEditing(true); }}>
          Rename
        </MenuItem>
        <MenuItem icon={<Share2 className="h-3.5 w-3.5" />} onClick={() => { setMenu(false); onShare(); }}>
          Share link
        </MenuItem>
        <MenuItem icon={<Trash2 className="h-3.5 w-3.5" />} danger onClick={() => { setMenu(false); setConfirm(true); }}>
          Delete
        </MenuItem>
      </Popover>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Delete conversation?"
        description={`“${conv.title}” and its answers will be permanently deleted.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              variant="danger"
              loading={m.deleteConversation.isPending}
              onClick={async () => {
                await m.deleteConversation.mutateAsync(conv.id);
                setConfirm(false);
                toast.success("Conversation deleted");
                if (active) navigate("/chat");
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  );
}

function ConversationList({ onNavigate }: { onNavigate?: () => void }) {
  const { workspace } = useWorkspace();
  const conversationId = useMatch("/chat/:conversationId")?.params.conversationId;
  const conversations = useConversations(workspace.id);
  const navigate = useNavigate();
  const [sharing, setSharing] = useState<Conversation | null>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-3 pt-4 pb-1.5">
        <span className="text-[11px] font-semibold tracking-wide text-zinc-400 uppercase">Conversations</span>
        <Tooltip content="New conversation">
          <button
            data-testid="new-conversation"
            onClick={() => {
              navigate("/chat");
              onNavigate?.();
            }}
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            aria-label="New conversation"
          >
            <Plus className="h-4 w-4" />
          </button>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3 scrollbar-thin">
        {conversations.isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="mx-1 h-9" />)}
        {conversations.data?.length === 0 && <p className="px-2.5 py-2 text-[12px] text-zinc-400">No conversations yet.</p>}
        {conversations.data?.map((c) => (
          <ConversationItem
            key={c.id}
            conv={c}
            active={c.id === conversationId}
            onShare={() => setSharing(c)}
            onNavigate={onNavigate}
          />
        ))}
      </div>
      {sharing && (
        <ShareDialog open onClose={() => setSharing(null)} conversationId={sharing.id} shareToken={sharing.share_token} />
      )}
    </div>
  );
}

function NavItem({ to, icon, children, onClick }: { to: string; icon: ReactNode; children: ReactNode; onClick?: () => void }) {
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={({ isActive }) =>
        cn(
          "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium transition-colors",
          isActive
            ? "bg-white text-zinc-900 shadow-xs ring-1 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-50 dark:ring-zinc-700"
            : "text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100",
        )
      }
    >
      <span className="[&>svg]:h-4 [&>svg]:w-4">{icon}</span>
      {children}
    </NavLink>
  );
}

function UserMenu() {
  const { me } = useWorkspace();
  const { logout } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative border-t border-zinc-200/70 p-2 dark:border-zinc-800">
      <Popover open={open} onClose={() => setOpen(false)} className="bottom-full mb-1.5 w-56">
        <div className="px-2.5 py-2">
          <div className="truncate text-[13px] font-medium">{me.user.name}</div>
          <div className="truncate text-[12px] text-zinc-500">{me.user.email}</div>
        </div>
        <MenuItem icon={theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />} onClick={toggleTheme}>
          {theme === "dark" ? "Light mode" : "Dark mode"}
        </MenuItem>
        {import.meta.env.VITE_DEMO === "1" && (
          <MenuItem icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => window.dispatchEvent(new Event("footnote:demo-reset"))}>
            Reset demo data
          </MenuItem>
        )}
        <MenuItem icon={<LogOut className="h-3.5 w-3.5" />} onClick={() => void logout()}>
          Log out
        </MenuItem>
      </Popover>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-200/60 dark:hover:bg-zinc-800" aria-label="Account menu">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 to-rose-400 text-[12px] font-semibold text-white">
          {me.user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-800 dark:text-zinc-200">{me.user.name}</span>
        {theme === "dark" ? <Moon className="h-3.5 w-3.5 text-zinc-400" /> : <Sun className="h-3.5 w-3.5 text-zinc-400" />}
      </button>
    </div>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { workspace } = useWorkspace();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between px-4">
        <Logo />
        <DemoBadge />
      </div>
      <div className="px-2">
        <WorkspaceSwitcher />
      </div>
      <nav className="mt-3 space-y-0.5 px-2">
        <NavItem to="/chat" icon={<MessageSquare />} onClick={onNavigate}>Chat</NavItem>
        <NavItem to="/documents" icon={<FileStack />} onClick={onNavigate}>Documents</NavItem>
        <NavItem to="/members" icon={<Users />} onClick={onNavigate}>Members</NavItem>
        {workspace.role === "owner" && (
          <NavItem to="/usage" icon={<BarChart3 />} onClick={onNavigate}>Usage</NavItem>
        )}
      </nav>
      <ConversationList onNavigate={onNavigate} />
      <UserMenu />
    </div>
  );
}

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const title = location.pathname.startsWith("/documents")
    ? "Documents"
    : location.pathname.startsWith("/members")
      ? "Members"
      : location.pathname.startsWith("/usage")
        ? "Usage"
        : "Chat";
  return (
    <div className="flex h-dvh overflow-hidden bg-white dark:bg-zinc-950">
      <aside className="hidden w-[264px] shrink-0 border-r border-zinc-200/80 bg-zinc-50 md:block dark:border-zinc-800 dark:bg-zinc-900/40">
        <SidebarContent />
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-zinc-950/40 animate-fade-in" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[284px] border-r border-zinc-200 bg-zinc-50 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-100 px-3 md:hidden dark:border-zinc-800">
          <button onClick={() => setMobileOpen(true)} className="rounded-md p-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800" aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <Logo compact />
          <span className="text-[14px] font-semibold">{title}</span>
          <span className="ml-auto">
            <DemoBadge />
          </span>
        </div>
        <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
