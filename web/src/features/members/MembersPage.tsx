import { Crown, UserMinus, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useMembers, useWorkspaceMutations } from "../../api/queries";
import type { Member, Role } from "../../api/types";
import { useToast } from "../../components/toast";
import { Badge, Button, Dialog, Input, PageHeader, Skeleton } from "../../components/ui";
import { timeAgo } from "../../lib/format";
import { useWorkspace } from "../../lib/workspace";

function RoleSelect({ value, onChange, disabled, label }: { value: Role; onChange: (r: Role) => void; disabled?: boolean; label: string }) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as Role)}
      className="h-9 rounded-lg border border-zinc-200 bg-white px-2 text-[13px] disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
    >
      <option value="member">Member</option>
      <option value="owner">Owner</option>
    </select>
  );
}

export function MembersPage() {
  const { workspace, me } = useWorkspace();
  const members = useMembers(workspace.id);
  const m = useWorkspaceMutations(workspace.id);
  const toast = useToast();
  const isOwner = workspace.role === "owner";
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [removing, setRemoving] = useState<Member | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    try {
      const added = await m.addMember.mutateAsync({ email: email.trim(), role });
      toast.success(`${added.name} added as ${added.role}`);
      setEmail("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add member");
    }
  }

  async function changeRole(member: Member, next: Role) {
    try {
      await m.changeRole.mutateAsync({ userId: member.user_id, role: next });
      toast.success(`${member.name} is now ${next === "owner" ? "an owner" : "a member"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not change role");
    }
  }

  return (
    <div>
      <PageHeader
        title="Members"
        description={
          isOwner
            ? "People in this workspace. Owners manage members and can see usage and costs."
            : "People in this workspace. Ask an owner to add or remove members."
        }
      />
      <div className="max-w-4xl space-y-6 px-6 py-6 md:px-8">
        {isOwner && (
          <form onSubmit={add} className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-4 sm:flex-row sm:items-center dark:border-zinc-800">
            <UserPlus className="hidden h-4 w-4 shrink-0 text-zinc-400 sm:block" />
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@company.com"
              aria-label="Email of an existing Footnote user"
              className="flex-1"
            />
            <div className="flex gap-2">
              <RoleSelect value={role} onChange={setRole} label="Role for new member" />
              <Button type="submit" disabled={!email.trim()} loading={m.addMember.isPending}>
                Add member
              </Button>
            </div>
          </form>
        )}
        {isOwner && <p className="-mt-4 text-[12px] text-zinc-400">The person needs a Footnote account first - they can register, then you add them by email.</p>}

        <div className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800">
          {members.isLoading && (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          )}
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {members.data?.map((mem) => {
              const self = mem.user_id === me.user.id;
              return (
                <li key={mem.user_id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-zinc-200 to-zinc-300 text-[13px] font-semibold text-zinc-700 dark:from-zinc-700 dark:to-zinc-800 dark:text-zinc-200">
                    {mem.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[13.5px] font-medium text-zinc-900 dark:text-zinc-100">
                      <span className="truncate">{mem.name}</span>
                      {self && <Badge>You</Badge>}
                    </div>
                    <div className="truncate text-[12.5px] text-zinc-500">
                      {mem.email} · joined {timeAgo(mem.joined_at)}
                    </div>
                  </div>
                  {isOwner ? (
                    <div className="flex items-center gap-2">
                      <RoleSelect value={mem.role} onChange={(r) => void changeRole(mem, r)} label={`Role for ${mem.name}`} disabled={m.changeRole.isPending} />
                      <Button variant="ghost" size="icon" onClick={() => setRemoving(mem)} aria-label={`Remove ${mem.name}`} title="Remove">
                        <UserMinus className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <Badge tone={mem.role === "owner" ? "brand" : "zinc"}>
                      {mem.role === "owner" && <Crown className="h-3 w-3" />}
                      {mem.role === "owner" ? "Owner" : "Member"}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={removing?.user_id === me.user.id ? "Leave workspace?" : "Remove member?"}
        description={removing ? `${removing.name} will lose access to ${workspace.name}.` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={m.removeMember.isPending}
              onClick={async () => {
                if (!removing) return;
                try {
                  await m.removeMember.mutateAsync(removing.user_id);
                  toast.success(`${removing.name} removed`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not remove member");
                }
                setRemoving(null);
              }}
            >
              Remove
            </Button>
          </>
        }
      />
    </div>
  );
}
