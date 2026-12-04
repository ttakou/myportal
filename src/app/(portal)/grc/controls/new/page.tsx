import Link from "next/link";
import { requireGrcCap } from "@/lib/grc/access";
import { getSettings, listPeople } from "@/lib/grc/data";
import { ControlForm } from "../../_components/control-forms";
import { Card } from "../../_components/bits";

export default async function NewControl() {
  const access = await requireGrcCap("/grc/controls/new", "controls.edit");
  const [people, settings] = await Promise.all([listPeople(), getSettings()]);
  return (
    <div className="space-y-4">
      <Link href="/grc/controls" className="text-sm text-muted-foreground hover:underline">← Controls</Link>
      <h1 className="text-2xl font-semibold tracking-tight">New control</h1>
      <Card>
        <ControlForm
          people={people}
          departments={settings.departments}
          initial={{ title: "", process: "", objective: "", description: "", department: "", ownerId: access.userId, nature: "preventive", automation: "manual", isKey: false, frequency: "", evidenceExpected: "" }}
        />
      </Card>
    </div>
  );
}
