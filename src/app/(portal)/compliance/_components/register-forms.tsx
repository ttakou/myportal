"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SEVERITY_LABEL } from "@/lib/compliance/rules";
import { DEFAULT_SYSTEM, DOMAIN_WORDS, KIND_LABEL, OUTCOME_LABEL, SYSTEMS, type Domain } from "@/lib/compliance/registers";
import { registerStep, reportRegisterFigures, saveRegisterItem } from "../register-actions";
import { Err, Fields, field, label, opts, PersonPick, useRun, type Person, type Spec } from "./stage2-forms";

type Opt = { id: string; label: string };
const choose = (xs: Opt[], empty: string) => Object.fromEntries([["", empty], ...xs.map((x) => [x.id, x.label])]);
const systems = Object.fromEntries([["", "—"], ...SYSTEMS.map((s) => [s, s])]);

/** Fields shown for each domain (the database accepts the same columns for all). */
function specFor(domain: Domain, x: { departments: string[]; assets: string[]; contracts: Opt[]; obligations: Opt[]; permits: Opt[]; canRestrict: boolean }): Spec[] {
  const w = DOMAIN_WORDS[domain];
  const head: Spec[] = [
    ["title", "Item", "text", true],
    ["kind", "Type", KIND_LABEL[domain]],
    ["department", "Department", opts(x.departments)],
    ["severity", "Severity", SEVERITY_LABEL],
    ["mandatory", "Mandatory", { true: "Mandatory (missed = non-compliance)", false: "Not mandatory" }],
    ["period_label", "Period (e.g. Nov 2026, Q1)"],
    ["due_date", "Due by", "date"],
    ["expiry_date", "Valid until", "date"],
  ];
  const counterparty: Spec[] = [
    ["counterparty", w.counterparty],
    ["counterparty_ref", w.counterpartyRef],
    ["agreement", w.agreement],
  ];
  const external: Spec[] = [
    ["external_system", "Source system", systems],
    ["external_ref", w.externalRef],
    ["external_as_of", "Source status as of", "date"],
  ];
  const money: Spec[] = [["amount", "Amount", "number"], ["currency", "Currency"]];
  const approval: Spec[] = [
    ["approval_required", "Approval", { false: "No approval needed", true: "Approval required before submission" }],
    ["approval_ref", "Approval reference"],
    ["approved_on", "Approved on", "date"],
  ];
  const links: Spec[] = [["obligation_id", "Recurring obligation it implements", choose(x.obligations, "— none —")]];
  const restricted: Spec[] = x.canRestrict ? [["restricted", "Confidentiality", { false: "Normal (register readers)", true: "Restricted (partner / sensitive information)" }]] : [];
  const body: Record<Domain, Spec[]> = {
    jv: [...counterparty, ["contract_id", "PSC / JOA in MyCompliance", choose(x.contracts, "— none —")], ...money, ...external, ...approval],
    finance: [...counterparty, ...money, ...external, ["legal_ref", "MyLegal dispute reference"], ...approval],
    hse: [...counterparty, ["asset", "Asset / site", opts(x.assets, "—")], ["permit_id", "Permit (condition source)", choose(x.permits, "— none —")], ...external],
    third_party: [...counterparty, ["outcome", "Approved screening / review outcome", { "": "—", ...OUTCOME_LABEL }], ...external, ...approval],
    equipment: [["equipment_ref", "Equipment / tag"], ["asset", "Asset / site", opts(x.assets, "—")], ...counterparty, ...external],
  };
  return [...head, ...body[domain], ...links, ...restricted, ["description", "What is required (source clause, scope)", "area"]];
}

export function RegisterItemForm({ domain, id, initial, renewFrom, departments, assets, contracts, obligations, permits, people, canRestrict }: {
  domain: Domain; id?: string; initial?: Record<string, string>; renewFrom?: { id: string; values: Record<string, string> };
  departments: string[]; assets: string[]; contracts: Opt[]; obligations: Opt[]; permits: Opt[]; people: Person[]; canRestrict: boolean;
}) {
  const blank: Record<string, string> = {
    title: "", kind: Object.keys(KIND_LABEL[domain])[0], department: departments[0] ?? "", severity: "medium", mandatory: "true", period_label: "", due_date: "", expiry_date: "",
    counterparty: "", counterparty_ref: "", agreement: "", contract_id: "", amount: "", currency: "XAF", external_system: DEFAULT_SYSTEM[domain], external_ref: "", external_as_of: "",
    legal_ref: "", approval_required: "false", approval_ref: "", approved_on: "", outcome: "", asset: "", equipment_ref: "", permit_id: "", obligation_id: "", restricted: "false",
    description: "", owner_id: "", deputy_id: "",
  };
  const [v, setV] = useState<Record<string, string>>(initial ?? (renewFrom ? { ...blank, ...renewFrom.values, due_date: "", expiry_date: "", external_ref: "", external_as_of: "", approval_ref: "", approved_on: "" } : blank));
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields v={v} setV={setV} spec={specFor(domain, { departments, assets, contracts, obligations, permits, canRestrict })} />
      <div className="grid gap-2 md:grid-cols-2">
        <PersonPick v={v} setV={setV} k="owner_id" text="Owner" people={people} />
        <PersonPick v={v} setV={setV} k="deputy_id" text="Deputy" people={people} />
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveRegisterItem(domain, { ...v, renewed_from_id: renewFrom?.id }, id), (r) => "id" in r && r.id && r.id !== id && router.push(`/compliance/registers/${r.id}`))}>
          {id ? "Save" : renewFrom ? "Register the renewal" : "Register"}
        </Button>
        <Err e={msg} />
      </div>
      {renewFrom && <p className="text-xs text-muted-foreground">The current item is kept as history (superseded).</p>}
    </fieldset>
  );
}

export function FiguresForm({ id, initial, words }: { id: string; initial: Record<string, string>; words: { externalRef: string } }) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["external_ref", words.externalRef],
          ["external_as_of", "Source status as of", "date"],
          ["amount", "Amount", "number"],
          ["currency", "Currency"],
          ["approval_ref", "Approval reference"],
          ["approved_on", "Approved on", "date"],
          ["legal_ref", "MyLegal reference"],
        ]}
      />
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" onClick={() => run(() => reportRegisterFigures(id, v))}>Save</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function RegisterSteps({ id, status, domain, isActor, canManage, canVerify, flagged }: { id: string; status: string; domain: string; isActor: boolean; canManage: boolean; canVerify: boolean; flagged: boolean }) {
  const { pending, msg, run } = useRun();
  const [note, setNote] = useState("");
  const ask = (q: string, step: string) => {
    const n = prompt(q);
    if (n) run(() => registerStep(id, step, n));
  };
  return (
    <div className="space-y-2">
      {status === "open" && isActor && (
        <fieldset disabled={pending} className="space-y-2">
          <label className={label}>Note for the verifier<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
          <Button type="button" size="sm" onClick={() => run(() => registerStep(id, "submit", note))}>Submit for verification</Button>
        </fieldset>
      )}
      {status === "submitted" && canVerify && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={pending} onClick={() => run(() => registerStep(id, "verify", ""))}>Verify</Button>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("What is missing or wrong?", "return")}>Return to owner</Button>
        </div>
      )}
      {canManage && !["cancelled", "superseded"].includes(status) && (
        <div className="flex flex-wrap gap-2">
          {domain === "third_party" && (
            <>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Basis of the conditional decision (restrictions, deadline)", "flag_conditional")}>Mark conditional</Button>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Basis of the non-compliant decision", "flag_non_compliant")}>Mark non-compliant</Button>
            </>
          )}
          {flagged && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Basis for clearing the flag", "clear_flag")}>Clear flag</Button>}
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is this item cancelled?", "cancel")}>Cancel item</Button>
        </div>
      )}
      <Err e={msg} />
    </div>
  );
}
