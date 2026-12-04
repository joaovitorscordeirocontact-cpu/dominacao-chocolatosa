"use client";

/** Cadastro e correção de quem participa sem aparelho. */
import { useEffect, useState } from "react";
import { CharacterEditor } from "@/components/character/CharacterEditor";
import { FitName } from "@/components/ui/FitName";
import { teamColor } from "@/lib/catalog";
import { newId } from "@/lib/id";
import { DEFAULT_LOOK } from "@/lib/look";
import { smallestTeams, teamViews } from "@/lib/room/model";
import type { Member, Snapshot } from "@/lib/room/types";
import type { Commands } from "@/lib/room/useCommand";
import type { Profile } from "@/lib/types";

/** Um formulário é uma pessoa: o identificador nasce com ele e vale até salvar. */
const blank = (): { id: string; profile: Profile } => ({ id: newId(), profile: { name: "", ...DEFAULT_LOOK } });

export function ManualPersonForm({
  snapshot,
  commands,
  member,
  onClose,
}: {
  snapshot: Snapshot;
  commands: Commands;
  /** Presente ao corrigir um cadastro; ausente ao adicionar. */
  member?: Member;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() =>
    member ? { id: member.id, profile: { name: member.name, ...member.look } } : blank(),
  );
  const [chosenTeam, setChosenTeam] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  // Depois do sorteio, o destino é escolhido entre as equipes menores.
  const needsTeam = !member && snapshot.room.status !== "lobby";
  const options = needsTeam ? smallestTeams(teamViews(snapshot)) : [];
  const teamId = options.length === 1 ? options[0].id : options.find((team) => team.id === chosenTeam)?.id;
  const name = draft.profile.name.trim();
  const ready = name !== "" && (!needsTeam || teamId !== undefined) && commands.pending === null;

  // Com chaves: `scrollTo` pode devolver uma promessa, que o React trataria
  // como limpeza do efeito.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [draft.id]);

  async function save() {
    if (!ready) return;
    const { color, hairColor, accessories } = draft.profile;
    const look = { color, hairColor, accessories };
    const args = { memberId: draft.id, name, look };
    if (member) {
      if (await commands.run("edit_manual", args)) onClose();
    } else if (await commands.run("add_manual", teamId ? { ...args, teamId } : args)) {
      setAdded((list) => [...list, name]);
      setDraft(blank());
      setChosenTeam("");
    }
  }

  return (
    <main className="safe-x mx-auto w-full max-w-5xl pt-[max(0.75rem,env(safe-area-inset-top))]">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="btn btn-ghost min-h-11! px-4! py-1! text-sm" onClick={onClose}>
          <span aria-hidden="true">←</span> {member ? "Voltar" : "Concluir"}
        </button>
        <span className="rounded-full bg-espresso/85 px-3 py-1 text-xs font-extrabold tracking-widest">
          SALA {snapshot.room.code}
        </span>
      </div>
      <h1 className="gold-text mt-3 text-center text-3xl leading-tight">
        {member ? "Corrigir participante" : "Adicionar participante"}
      </h1>
      <p className="mt-1 text-center text-sm text-cream/85">Para quem participa sem celular. Não cria conta.</p>
      <p role="status" className="mt-2 min-h-6 text-center text-sm font-extrabold text-gold">
        {added.length > 0 &&
          `✓ ${added.at(-1)} na sala · ${added.length} ${added.length === 1 ? "cadastro" : "cadastros"} agora`}
      </p>

      {needsTeam && (
        <fieldset className="panel mb-3 p-3">
          <legend className="sr-only">Equipe de destino</legend>
          <p className="mb-2 font-extrabold" aria-hidden="true">
            Equipe de destino
          </p>
          <div className="grid grid-cols-2 gap-2">
            {options.map((team) => (
              <button
                key={team.id}
                type="button"
                aria-pressed={team.id === teamId}
                onClick={() => setChosenTeam(team.id)}
                className={`min-h-12 min-w-0 cursor-pointer rounded-xl border-2 border-l-8 px-2 text-sm font-extrabold ${
                  team.id === teamId ? "bg-cream text-espresso" : "bg-espresso/70"
                }`}
                style={{ borderColor: teamColor(team.slot) }}
              >
                <FitName className="text-sm">{`${team.id === teamId ? "✓ " : ""}${team.label}`}</FitName>
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-cream/75">As equipes menores aparecem aqui. Ninguém é redistribuído.</p>
        </fieldset>
      )}

      <CharacterEditor
        key={draft.id}
        nameLabel="Nome de quem vai participar"
        namePlaceholder="Nome da pessoa"
        profile={draft.profile}
        onChange={(profile) => setDraft((current) => ({ ...current, profile }))}
        footer={
          <>
            {name === "" && <p className="text-sm font-bold text-blush">Escreva o nome. Os acessórios são opcionais.</p>}
            {name !== "" && needsTeam && !teamId && (
              <p className="text-sm font-bold text-blush">Escolha a equipe de destino.</p>
            )}
            <button type="button" className="btn btn-primary text-lg" disabled={!ready} onClick={() => void save()}>
              {member ? "Salvar correção" : "Adicionar à sala"}
            </button>
          </>
        }
      />
    </main>
  );
}
