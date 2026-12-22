"use client";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/common/form-field";
import { changeOwnPassword } from "@/lib/actions/account";
import { safeAction } from "@/lib/client/safe-action";

type Values = { current: string; next: string; confirm: string };

export function PasswordForm({ minLength }: { minLength: number }) {
  const form = useForm<Values>({ defaultValues: { current: "", next: "", confirm: "" } });
  const errors = form.formState.errors;
  const onSubmit = form.handleSubmit(async (values) => {
    const r = await safeAction(() => changeOwnPassword(values));
    if (!r.ok) {
      for (const [k, msg] of Object.entries(r.fieldErrors ?? {})) form.setError(k as keyof Values, { message: msg });
      toast.error(r.error);
      return;
    }
    form.reset();
    toast.success("パスワードを変更しました。ほかの端末ではログインし直してください");
  });
  return (
    <form onSubmit={onSubmit} className="grid max-w-md gap-4" noValidate>
      <Field label="今のパスワード" htmlFor="pw-current" required error={errors.current?.message}>
        <Input id="pw-current" type="password" autoComplete="current-password" {...form.register("current")} />
      </Field>
      <Field label="新しいパスワード" htmlFor="pw-next" required error={errors.next?.message} hint={`${minLength}文字以上。ほかのサービスと同じものは避けてください`}>
        <Input id="pw-next" type="password" autoComplete="new-password" {...form.register("next")} />
      </Field>
      <Field label="新しいパスワード（確認）" htmlFor="pw-confirm" required error={errors.confirm?.message}>
        <Input id="pw-confirm" type="password" autoComplete="new-password" {...form.register("confirm")} />
      </Field>
      <div>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
          変更する
        </Button>
      </div>
    </form>
  );
}
