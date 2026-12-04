import Link from "next/link";
import { requireLegalCap } from "@/lib/legal/access";
import { getSettings } from "@/lib/legal/data";
import { Card } from "../../_components/ui";
import { NewRequestForm } from "../../_components/advice-forms";

export default async function NewAdvice() {
  await requireLegalCap("/legal/advice/new", "advice.request");
  const settings = await getSettings();
  return (
    <div className="space-y-4">
      <Link href="/legal/advice" className="text-sm text-muted-foreground hover:underline">← Legal requests</Link>
      <h1 className="text-2xl font-semibold tracking-tight">New legal request</h1>
      <Card><NewRequestForm departments={settings.departments} /></Card>
    </div>
  );
}
