"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Avatar } from "@/components/mascot/Avatar";
import { CaptainFactory } from "@/components/player/FactoryStage";
import { SpyPanel } from "@/components/player/SpyPanel";
import { DeleteRoomDialog } from "@/components/room/DeleteRoomDialog";
import { CommandFeedback, ConnectionBadge, ConnectionWarning } from "@/components/room/Feedback";
import { FinalStandings, Scoreboard } from "@/components/room/Scoreboard";
import { ConfirmButton } from "@/components/ui/ConfirmButton";
import { FitName } from "@/components/ui/FitName";
import { teamColor } from "@/lib/catalog";
import {
  chocolates,
  eventText,
  inPlayOrder,
  memberName,
  signed,
  smallestTeams,
  STAGE_LABELS,
  stageLabel,
  teamViews,
  type TeamView,
} from "@/lib/room/model";
import { deletingHere, justDeleted } from "@/lib/room/memory";
import type { Member, RoundStage as Stage, Snapshot } from "@/lib/room/types";
import { useCommand, type Commands } from "@/lib/room/useCommand";
import type { Room } from "@/lib/room/useRoom";
import { InvitePanel } from "./InvitePanel";
import { FactoriesStage, LobbyStage } from "./LobbyStages";
import { ManualPersonForm } from "./ManualPersonForm";
import { RoundStage } from "./RoundStages";

type Props = { snapshot: Snapshot; commands: Commands };

function Steps({ stage }: { stage: Stage }) {
  const all = Object.keys(STAGE_LABELS) as Stage[];
  const current = all.indexOf(stage);
  return (
    <ol className="mt-2 grid grid-cols-7 gap-1" aria-label="Etapas da rodada">
      {all.map((item, index) => (
        <li
          key={item}
          aria-current={index === current ? "step" : undefined}
          className={`h-2 rounded-full ${index < current ? "bg-gold" : index === current ? "bg-pink" : "bg-cream/20"}`}
        >
          <span className="sr-only">{STAGE_LABELS[item]}</span>
        </li>
      ))}
    </ol>
  );
}

function Panel({ title, open, children }: { title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="panel p-3" open={open}>
      <summary className="min-h-11 cursor-pointer content-center text-lg font-black">{title}</summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

/** Controles de uma pessoa: colocar numa equipe, tornar capitã, corrigir ou remover. */
function PersonRow({
  member,
  snapshot,
  commands,
  teams,
  onEdit,
}: Props & { member: Member; teams: TeamView[]; onEdit: () => void }) {
  const team = teams.find((item) => item.id === member.teamId);
  const busy = commands.pending !== null;
  const status = snapshot.room.status;
  const waiting = member.kind === "player" && !team && (status === "factories" || status === "playing");
  const [open, setOpen] = useState(false);

  return (
    <li className="rounded-xl bg-espresso/60 p-2">
      <div className="flex items-center gap-2">
        {member.kind === "player" ? (
          <Avatar look={member.look} className="size-11" />
        ) : (
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full border-2 border-gold font-black">
            TV
          </span>
        )}
        <span className="min-w-0 flex-1">
          <FitName className="leading-tight font-extrabold">
            {member.kind === "screen" ? "Telão" : memberName(member)}
          </FitName>
          {team && (
            <span className="block border-l-4 pl-1 text-xs" style={{ borderColor: teamColor(team.slot) }}>
              <FitName className="text-xs">
                {`${team.label}${member.isCaptain ? " · capitão" : ""} · ${member.battles} bat.`}
              </FitName>
            </span>
          )}
          {waiting && <span className="text-xs font-black text-gold">Aguardando equipe</span>}
          {member.manual && <span className="block text-xs text-cream/70">Sem aparelho</span>}
        </span>
        {status !== "ended" && !waiting && (member.kind === "screen" || member.manual || !team || !member.isCaptain) && (
          <button
            type="button"
            className="btn btn-ghost min-h-11! shrink-0 px-3! py-1! text-xs"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            Opções
          </button>
        )}
      </div>
      {waiting && (
        <div className="mt-2 grid gap-2">
          {smallestTeams(teams)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                className="btn btn-gold min-h-11! text-xs"
                disabled={busy}
                onClick={() => void commands.run("assign_member", { memberId: member.id, teamId: item.id })}
              >
                Colocar em {item.label}
              </button>
            ))}
          <ConfirmButton
            className="btn btn-ghost min-h-11! text-xs"
            confirmLabel={`Remover ${memberName(member)}`}
            disabled={busy}
            onConfirm={() => void commands.run("remove_member", { memberId: member.id })}
          >
            Remover da sala
          </ConfirmButton>
        </div>
      )}
      {open && !waiting && (
        <div className="mt-2">
          {team && !member.isCaptain && (
            <ConfirmButton
              className="btn btn-ghost min-h-11! w-full text-xs"
              confirmLabel={`Passar a liderança para ${memberName(member)}`}
              disabled={busy}
              onConfirm={() => void commands.run("set_captain", { teamId: team.id, memberId: member.id })}
            >
              {member.manual ? "Tornar capitão" : "Tornar capitão (se o aparelho do capitão falhar)"}
            </ConfirmButton>
          )}
          {member.manual && (
            <button type="button" className="btn btn-ghost mt-2 min-h-11! w-full text-xs" onClick={onEdit}>
              Corrigir nome e mascote
            </button>
          )}
          {/* Em equipe, só um cadastro sem aparelho pode sair, e antes da partida. */}
          {(!team || (member.manual && status === "factories")) && (
            <div className="mt-2">
              <ConfirmButton
                className="btn btn-ghost min-h-11! w-full text-xs"
                confirmLabel={`Confirmar remoção de ${memberName(member)}`}
                disabled={busy}
                onConfirm={() => void commands.run("remove_member", { memberId: member.id })}
              >
                {member.manual ? "Remover cadastro" : "Remover da sala"}
              </ConfirmButton>
              {team && member.isCaptain && (
                <p className="mt-1 text-xs text-cream/75">A liderança passa a outra pessoa da equipe.</p>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function PaymentHistory({ snapshot }: { snapshot: Snapshot }) {
  const teams = teamViews(snapshot);
  const rounds = [...new Set(snapshot.payments.map((payment) => payment.round))].reverse();
  if (!rounds.length) return <p className="text-sm">Nenhum pagamento ainda.</p>;
  return (
    <ol className="grid gap-2">
      {rounds.map((round) => (
        <li key={round} className="rounded-xl bg-espresso/60 p-2 text-sm">
          <strong>Rodada {round}</strong>
          <ul>
            {snapshot.payments
              .filter((payment) => payment.round === round)
              .map((payment) => (
                <li key={payment.teamId}>
                  {teams.find((team) => team.id === payment.teamId)?.label}: {payment.startBalance} →{" "}
                  <strong>{payment.finalBalance}</strong> (maleta {payment.caseNumber}:{" "}
                  {signed(payment.effective)}, bônus {signed(payment.bonus)})
                </li>
              ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** Sair não apaga nada; apagar remove a partida para todos. */
function RoomSettings({ snapshot }: { snapshot: Snapshot }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const { id, code, status, round } = snapshot.room;
  return (
    <div className="grid gap-4 text-center">
      <div className="grid gap-1">
        <Link href="/" className="btn btn-ghost text-sm">
          Sair da sala
        </Link>
        <p className="text-xs text-cream/80">
          Não apaga nada. A partida continua salva e você volta por “Minhas salas”.
        </p>
      </div>
      <div className="grid gap-1 border-t border-cream/15 pt-3">
        <button type="button" className="btn btn-danger text-sm" onClick={() => setAsking(true)}>
          Apagar sala
        </button>
        <p className="text-xs text-cream/80">
          Remove permanentemente a partida e os dados dela, para todos os participantes.
        </p>
      </div>
      {asking && (
        <DeleteRoomDialog
          room={{ roomId: id, code, status, round }}
          onCancel={() => setAsking(false)}
          onDeleted={(deleted) => {
            // "Minhas salas" já abriu pelo aviso do banco: nada mais a fazer.
            if (!deletingHere.has(deleted)) return;
            justDeleted.code = deleted;
            router.replace("/salas/");
          }}
        />
      )}
    </div>
  );
}

export function ModeratorView({ room }: { room: Room & { snapshot: Snapshot } }) {
  const { snapshot } = room;
  const commands = useCommand(snapshot.room.id, room.refresh);
  const { status, stage, round, maxRounds } = snapshot.room;
  const teams = teamViews(snapshot);
  const people = snapshot.members.filter((member) => member.kind !== "moderator");
  const waiting = people.filter((m) => m.kind === "player" && !m.teamId && status !== "lobby");
  /** Tela sobreposta: cadastro de alguém ou fábrica de equipe sem aparelho. */
  const [open, setOpen] = useState<{ add: true } | { edit: string } | { factory: string } | null>(null);
  const close = () => setOpen(null);
  const editing = open && "edit" in open ? snapshot.members.find((m) => m.id === open.edit && m.manual) : undefined;
  const factory = open && "factory" in open ? teams.find((team) => team.id === open.factory) : undefined;
  // A tela some sozinha se deixar de fazer sentido (pessoa removida, etapa mudou).
  const overlay =
    status === "ended" || !open ? null : "add" in open ? (
      <ManualPersonForm snapshot={snapshot} commands={commands} onClose={close} />
    ) : editing ? (
      <ManualPersonForm key={editing.id} snapshot={snapshot} commands={commands} member={editing} onClose={close} />
    ) : factory && status === "factories" && factory.captain?.manual ? (
      <main className="safe-x mx-auto w-full max-w-5xl pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button type="button" className="btn btn-ghost min-h-11! px-4! py-1! text-sm" onClick={close}>
          <span aria-hidden="true">←</span> Voltar
        </button>
        <h1 className="gold-text my-3 text-center text-2xl leading-tight">Fábrica de quem está sem aparelho</h1>
        <CaptainFactory
          key={factory.id}
          proxy
          roomId={snapshot.room.id}
          team={factory}
          commands={commands}
          refresh={room.refresh}
        />
      </main>
    ) : null;

  return (
    <>
    <CommandFeedback commands={commands} />
    {overlay}
    {/* Fica montada, para não perder o que já foi marcado (capitães, ordem…). */}
    <main
      hidden={overlay !== null}
      className="safe-x mx-auto w-full max-w-7xl pt-[max(0.75rem,env(safe-area-inset-top))] pb-10"
    >
      <header className="mb-4">
        <div className="flex items-center justify-between gap-2">
          <p className="rounded-full bg-espresso/85 px-3 py-1 text-xs font-extrabold tracking-widest">
            MODERAÇÃO · SALA {snapshot.room.code}
          </p>
          <ConnectionBadge room={room} />
        </div>
        <h1 className="gold-text mt-2 text-center text-2xl leading-tight sm:text-4xl">
          {status === "playing" ? `Rodada ${round} de ${maxRounds}` : stageLabel(snapshot)}
        </h1>
        {status === "playing" && (
          <>
            <p className="text-center text-sm font-black">{stageLabel(snapshot)}</p>
            <Steps stage={stage!} />
          </>
        )}
      </header>
      <ConnectionWarning room={room} />
      {waiting.length > 0 && (
        <p role="status" className="mb-3 rounded-2xl border-2 border-gold bg-gold/15 p-3 text-sm font-bold">
          {waiting.length === 1 ? "Há uma pessoa" : `Há ${waiting.length} pessoas`} sem equipe. Decida em “Pessoas”.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div key={`${status}-${stage}`} className="screen-enter min-w-0">
          {status === "lobby" && (
            <LobbyStage snapshot={snapshot} commands={commands} onAdd={() => setOpen({ add: true })} />
          )}
          {status === "factories" && (
            <FactoriesStage snapshot={snapshot} commands={commands} onFactory={(id) => setOpen({ factory: id })} />
          )}
          {status === "playing" && <RoundStage snapshot={snapshot} commands={commands} />}
          {status === "playing" &&
            inPlayOrder(teams)
              .filter((team) => team.captain?.manual)
              .map((team) => (
                <SpyPanel
                  key={team.id}
                  snapshot={snapshot}
                  teams={teams}
                  refresh={room.refresh}
                  forTeam={team}
                />
              ))}
          {status === "ended" && (
            <section>
              <h2 className="mb-3 text-xl font-black">
                Classificação após {round} {round === 1 ? "rodada" : "rodadas"}
              </h2>
              <FinalStandings snapshot={snapshot} />
            </section>
          )}
          {status === "playing" && (
            <div className="mt-5">
              <h2 className="mb-2 font-black">Placar · estoque total: {chocolates(snapshot.room.totalChocolates ?? 0)}</h2>
              <Scoreboard snapshot={snapshot} />
            </div>
          )}
        </div>

        <aside className="grid min-w-0 grid-cols-1 gap-3" aria-label="Sala">
          <Panel key={status === "lobby" ? "convite-aberto" : "convite"} title="Convite e telão" open={status === "lobby"}>
            <InvitePanel snapshot={snapshot} commands={commands} />
          </Panel>
          <Panel
            key={waiting.length ? "pessoas-aberto" : "pessoas"}
            title={`Pessoas (${people.filter((m) => m.kind === "player").length})`}
            open={waiting.length > 0}
          >
            {status !== "ended" && (
              <button type="button" className="btn btn-gold mb-2 w-full text-sm" onClick={() => setOpen({ add: true })}>
                Adicionar participante
              </button>
            )}
            <ul className="grid gap-2">
              {people.map((member) => (
                <PersonRow
                  key={member.id}
                  member={member}
                  snapshot={snapshot}
                  commands={commands}
                  teams={teams}
                  onEdit={() => setOpen({ edit: member.id })}
                />
              ))}
              {people.length === 0 && <li className="text-sm">Ninguém entrou ainda.</li>}
            </ul>
          </Panel>
          {snapshot.payments.length > 0 && (
            <Panel title="Pagamentos">
              <PaymentHistory snapshot={snapshot} />
            </Panel>
          )}
          <Panel title="Configurações da sala">
            <RoomSettings snapshot={snapshot} />
          </Panel>
          <Panel title="Histórico">
            <ol className="grid max-h-96 gap-1 overflow-y-auto text-sm" tabIndex={0} aria-label="Histórico da sala">
              {snapshot.history.map((entry) => (
                <li key={entry.id} className="rounded-lg bg-espresso/60 px-2 py-1">
                  {entry.round > 0 && <span className="text-gold">R{entry.round} · </span>}
                  {eventText(entry, snapshot)}
                </li>
              ))}
            </ol>
          </Panel>
        </aside>
      </div>
    </main>
    </>
  );
}
