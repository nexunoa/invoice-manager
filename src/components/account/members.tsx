"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Check, Copy, KeyRound, Loader2, UserPlus, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ConfirmButton } from "@/components/common/confirm-button";
import { Field } from "@/components/common/form-field";
import { addMember, disableMember, resetMemberPassword } from "@/lib/actions/account";
import { safeAction } from "@/lib/client/safe-action";
import { ROLE_LABEL, type AppRole } from "@/lib/domain/labels";

/** 初期パスワードを1回だけ見せるダイアログ（閉じたら二度と表示できない） */
function PasswordReveal({ shown, onClose }: { shown: { name: string; email: string | null; password: string } | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open={!!shown} onOpenChange={(v) => { if (!v) { setCopied(false); onClose(); } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{shown?.name} さんの初期パスワード</DialogTitle>
          <DialogDescription>
            この画面を閉じると、もう表示できません。本人に安全な方法で伝え、最初のログインのあと「パスワードの変更」で変えてもらってください。
          </DialogDescription>
        </DialogHeader>
        <dl className="grid gap-2 text-sm">
          {shown?.email && (<div><dt className="text-xs text-muted-foreground">メールアドレス</dt><dd className="font-medium">{shown.email}</dd></div>)}
          <div>
            <dt className="text-xs text-muted-foreground">初期パスワード</dt>
            <dd className="flex items-center gap-2">
              <code className="rounded bg-muted px-2 py-1 font-mono text-base tracking-wider" data-testid="initial-password">{shown?.password}</code>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(shown?.password ?? "");
                    setCopied(true);
                  } catch {
                    toast.error("コピーできませんでした。手で書き写してください");
                  }
                }}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied ? "コピーしました" : "コピー"}
              </Button>
            </dd>
          </div>
        </dl>
        <DialogFooter><Button onClick={() => { setCopied(false); onClose(); }}>閉じる</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type FormValues = { email: string; display_name: string; title: string; role: AppRole };

export function AddMemberButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ name: string; email: string; password: string } | null>(null);
  const form = useForm<FormValues>({ defaultValues: { email: "", display_name: "", title: "", role: "member" } });
  const errors = form.formState.errors;
  const onSubmit = form.handleSubmit(async (values) => {
    const r = await safeAction(() => addMember(values));
    if (!r.ok) {
      for (const [k, msg] of Object.entries(r.fieldErrors ?? {})) form.setError(k as keyof FormValues, { message: msg });
      toast.error(r.error);
      return;
    }
    setOpen(false);
    setShown({ name: values.display_name, email: values.email, password: r.data!.password });
    form.reset();
    router.refresh();
  });
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><UserPlus aria-hidden />社員を加える</Button>
      <Dialog open={open} onOpenChange={(v) => !form.formState.isSubmitting && setOpen(v)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>社員を加える</DialogTitle>
            <DialogDescription>ログイン用の初期パスワードを作ります。次の画面で1回だけ表示します。</DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="grid gap-4" noValidate>
            <Field label="名前" htmlFor="m-name" required error={errors.display_name?.message}>
              <Input id="m-name" maxLength={50} {...form.register("display_name")} />
            </Field>
            <Field label="メールアドレス" htmlFor="m-email" required error={errors.email?.message} hint="ログインに使います">
              <Input id="m-email" type="email" autoComplete="off" maxLength={200} {...form.register("email")} />
            </Field>
            <Field label="役職" htmlFor="m-title" error={errors.title?.message}>
              <Input id="m-title" maxLength={50} {...form.register("title")} />
            </Field>
            <Field label="権限" htmlFor="m-role" required error={errors.role?.message}>
              <select id="m-role" className="h-9 rounded-md border border-input bg-card px-2 text-sm" {...form.register("role")}>
                {(Object.keys(ROLE_LABEL) as AppRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={form.formState.isSubmitting}>キャンセル</Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
                加える
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PasswordReveal shown={shown} onClose={() => setShown(null)} />
    </>
  );
}

/** 社員1人分の操作：パスワードの再発行・ログインの停止 */
export function MemberActions({ id, name, email, active }: { id: string; name: string; email: string | null; active: boolean }) {
  const router = useRouter();
  const [shown, setShown] = useState<{ name: string; email: string | null; password: string } | null>(null);
  return (
    <div className="flex flex-wrap gap-1.5">
      <ConfirmButton
        size="sm"
        label={active ? "パスワード再発行" : "ログインを再開"}
        icon={<KeyRound aria-hidden />}
        title={active ? `${name} さんのパスワードを作り直しますか？` : `${name} さんのログインを再開しますか？`}
        description="新しい初期パスワードを作ります。今のパスワードは使えなくなり、ログイン中の端末はすべてログアウトします。"
        confirmLabel="作り直す"
        onConfirm={async () => {
          const r = await safeAction(() => resetMemberPassword(id));
          if (!r.ok) { toast.error(r.error); return false; }
          setShown({ name, email, password: r.data!.password });
          router.refresh();
          return true;
        }}
      />
      {active && (
        <ConfirmButton
          size="sm"
          label="ログインを止める"
          icon={<UserX aria-hidden />}
          destructive
          title={`${name} さんのログインを止めますか？`}
          description="退職したときなどに使います。作った書類や履歴は残ります。あとで「ログインを再開」で戻せます。"
          confirmLabel="止める"
          onConfirm={async () => {
            const r = await safeAction(() => disableMember(id));
            if (!r.ok) { toast.error(r.error); return false; }
            toast.success(`${name} さんのログインを止めました`);
            router.refresh();
            return true;
          }}
        />
      )}
      <PasswordReveal shown={shown} onClose={() => setShown(null)} />
    </div>
  );
}
