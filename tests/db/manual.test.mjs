// Participantes cadastrados pela moderação, sem aparelho.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { createTestDatabase, runAs } from "./database.mjs";
import { call, createGame, rejects } from "./game.mjs";

let db;
before(async () => (db = await createTestDatabase()));
after(async () => db?.close());

const look = { color: "verde", accessories: { chapeu: "coroa" } };

async function addManual(game, name, extra = {}, memberId = randomUUID()) {
  await game.mod("add_manual", { memberId, name, look, ...extra });
  return memberId;
}
const member = async (game, id) => (await game.snapshot()).members.find((m) => m.id === id);
const players = async (game) => (await game.snapshot()).members.filter((m) => m.kind === "player");
const spyFor = (user, game, team, number) => call(db, user, "dc_spy_for", [game.roomId, team, number]);
const manualSpies = (user, game) => call(db, user, "dc_manual_spies", [game.roomId]);

/** Sala só com cadastros manuais, já dividida em `teamCount` equipes. */
async function manualRoom(count, teamCount) {
  const game = await createGame(db, 0);
  const ids = [];
  for (let i = 1; i <= count; i += 1) ids.push(await addManual(game, `Manual ${i}`));
  if (teamCount) await game.mod("form_teams", { captainIds: ids.slice(0, teamCount) });
  return { game, ids };
}

const teamsOf = async (game) => {
  const { teams, members } = await game.snapshot();
  return teams.map((team) => {
    const inTeam = members.filter((m) => m.teamId === team.id);
    return { id: team.id, members: inTeam, captain: inTeam.find((m) => m.isCaptain) };
  });
};

test("várias pessoas pelo mesmo moderador: identidades próprias, sem usuário e sem moderação", async () => {
  const game = await createGame(db, 1);
  const a = await addManual(game, "Ana");
  const b = await addManual(game, "Ana");
  const c = await addManual(game, "Bia", { look: undefined });
  assert.equal(new Set([a, b, c]).size, 3, "nomes iguais são pessoas diferentes");
  const list = await players(game);
  assert.deepEqual(list.map((m) => [m.name, m.manual]), [["Pessoa 1", false], ["Ana", true], ["Ana", true], ["Bia", true]]);
  assert.ok(list.every((m) => !m.isCaptain && m.battles === 0 && m.kind === "player"));
  assert.deepEqual((await member(game, c)).look, { color: "rosa", hairColor: "castanho", accessories: {} });
  assert.equal((await member(game, a)).look.accessories.chapeu, "coroa");

  const rows = await game.admin("select user_id, kind from dominacao.members where id = any($1)", [[a, b, c]]);
  assert.ok(rows.every((r) => r.user_id === null && r.kind === "player"));
  assert.equal((await game.snapshot()).me.kind, "moderator", "o moderador continua sendo ele mesmo");
  assert.equal((await call(db, game.moderator, "dc_owned_rooms", []))[0].players, 4);
  await assert.rejects(game.admin("update dominacao.members set user_id = null where kind = 'moderator' and room_id = $1",
    [game.roomId]), /only_players_without_device/);
});

test("repetição do mesmo formulário não duplica, mesmo com outro pedido ou nome corrigido", async () => {
  const game = await createGame(db, 0);
  const memberId = randomUUID();
  const commandId = randomUUID();
  const send = (name, id = commandId) => game.mod("add_manual", { memberId, name, look }, id);
  const results = await Promise.all([send("Caio"), send("Caio"), send("Caio"), send("Caio", randomUUID())]);
  assert.ok(results.every((r) => r.ok));
  await send("Caio Silva", randomUUID());
  assert.deepEqual((await players(game)).map((m) => m.name), ["Caio Silva"]);

  const other = await createGame(db, 0);
  await rejects(other.mod("add_manual", { memberId, name: "Roubo", look }), "bad_arguments");
  const [device] = (await createGame(db, 1)).players;
  await rejects(game.mod("add_manual", { memberId: device.id, name: "x", look }), "bad_arguments");
  await rejects(game.mod("add_manual", { memberId: randomUUID(), name: "   ", look }), "name_required");
  await rejects(game.mod("add_manual", { name: "Sem id", look }), "bad_arguments");
});

test("só o moderador da sala cadastra, corrige e remove", async () => {
  const game = await createGame(db, 2);
  const other = await createGame(db, 1);
  const screen = (await game.join("", "screen")).user;
  const id = await addManual(game, "Duda");
  const attempts = (user) => [
    () => game.command(user, "add_manual", { memberId: randomUUID(), name: "Intruso", look }),
    () => game.command(user, "edit_manual", { memberId: id, name: "Intruso", look }),
    () => game.command(user, "remove_member", { memberId: id }),
  ];
  for (const user of [game.players[0].user, screen]) {
    for (const attempt of attempts(user)) await rejects(attempt(), "moderator_only");
  }
  for (const user of [other.moderator, other.players[0].user, randomUUID()]) {
    for (const attempt of attempts(user)) await rejects(attempt(), "not_member");
  }
  await rejects(other.mod("edit_manual", { memberId: id, name: "Intruso", look }), "member_not_found");
  await rejects(other.mod("remove_member", { memberId: id }), "member_not_found");
  await rejects(game.mod("edit_manual", { memberId: game.players[0].id, name: "Outro", look }), "member_not_found");
  await assert.rejects(runAs(db.pool, game.moderator,
    "insert into dominacao.members (room_id, kind, name) values ($1, 'player', 'x')", [game.roomId]), /permission denied/);
  assert.equal((await member(game, id)).name, "Duda");

  await game.mod("edit_manual", { memberId: id, name: "Duda Souza", look: { color: "azul" } });
  assert.deepEqual([(await member(game, id)).name, (await member(game, id)).look.color], ["Duda Souza", "azul"]);
});

test("sorteio equilibrado com pessoas com e sem aparelho", async () => {
  for (const teamCount of [2, 3, 4]) {
    const game = await createGame(db, 5);
    const manual = [];
    for (let i = 1; i <= 6; i += 1) manual.push(await addManual(game, `M${i}`));
    await game.mod("form_teams", { captainIds: [game.players[0].id, ...manual.slice(0, teamCount - 1)] });
    const teams = await teamsOf(game);
    const sizes = teams.map((t) => t.members.length);
    assert.equal(sizes.reduce((s, n) => s + n, 0), 11);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, sizes.join());
    assert.ok(teams.every((t) => t.captain));
  }
});

test("depois do sorteio, o moderador escolhe o destino e nada é redistribuído", async () => {
  const { game } = await manualRoom(5, 2);
  const before = (await players(game)).map((m) => [m.id, m.teamId]);
  const teams = await teamsOf(game);
  const [small, big] = [...teams].sort((a, b) => a.members.length - b.members.length);
  await rejects(addManual(game, "Nova"), "team_required");
  await rejects(addManual(game, "Nova", { teamId: big.id }), "unbalanced_team");
  await rejects(addManual(game, "Nova", { teamId: randomUUID() }), "team_not_found");
  const other = await manualRoom(2, 2);
  await rejects(addManual(game, "Nova", { teamId: (await teamsOf(other.game))[0].id }), "team_not_found");
  const id = await addManual(game, "Nova", { teamId: small.id });
  assert.equal((await member(game, id)).teamId, small.id);
  assert.deepEqual((await players(game)).filter((m) => m.id !== id).map((m) => [m.id, m.teamId]), before);
});

test("remover antes da partida ajusta a liderança sem quebrar a sala", async () => {
  const { game, ids } = await manualRoom(6, 2);
  let teams = await teamsOf(game);
  const removed = teams[0].captain.id;
  await game.mod("remove_member", { memberId: removed });
  teams = await teamsOf(game);
  assert.ok(teams.every((t) => t.captain), "cada equipe continua com capitão");
  assert.equal((await players(game)).length, 5);
  const regular = teams[0].members.find((m) => !m.isCaptain);
  await game.mod("remove_member", { memberId: regular.id });
  await rejects(game.mod("remove_member", { memberId: (await teamsOf(game))[0].captain.id }), "team_would_be_empty");
  assert.equal(ids.length - (await players(game)).length, 2);

  // Quem tem aparelho continua saindo só ao refazer a divisão; no lobby, sai direto.
  const mixed = await createGame(db, 3);
  const lonely = await addManual(mixed, "Solta");
  await mixed.mod("remove_member", { memberId: lonely });
  await mixed.mod("form_teams", { captainIds: mixed.players.slice(0, 2).map((p) => p.id) });
  await rejects(mixed.mod("remove_member", { memberId: mixed.players[2].id }), "member_in_team");

  // Preferência de sucessor: alguém com aparelho.
  const pick = await createGame(db, 0);
  const lead = await addManual(pick, "Lider");
  const second = await addManual(pick, "Outro lider");
  for (let i = 0; i < 3; i += 1) await addManual(pick, `M${i}`);
  const phone = await pick.join("Com celular");
  const phoneId = (await pick.snapshot(phone.user)).me.memberId;
  await pick.mod("form_teams", { captainIds: [lead, second] });
  const withPhone = (await member(pick, phoneId)).teamId;
  const target = (await teamsOf(pick)).find((t) => t.id === withPhone);
  await pick.mod("remove_member", { memberId: target.captain.id });
  assert.equal((await member(pick, phoneId)).isCaptain, true);
});

test("partida inteira conduzida pela moderação para equipes sem aparelho", async () => {
  const { game, ids } = await manualRoom(6, 2);
  const outsider = await createGame(db, 2);
  let teams = await teamsOf(game);
  const [a, b] = teams;
  const factory = { name: "Sem Celular", model: "castelo", background: "festa-uva", ready: true };

  await rejects(game.mod("set_factory", factory), "captain_only");
  await rejects(game.command(outsider.moderator, "set_factory", { ...factory, teamId: a.id }), "not_member");
  await rejects(outsider.mod("set_factory", { ...factory, teamId: a.id }), "team_not_found");
  for (const team of teams) await game.mod("set_factory", { ...factory, teamId: team.id });
  await game.mod("set_economy", { total: 600, initialPerTeam: 20 });
  await game.mod("start_match");
  await rejects(game.mod("remove_member", { memberId: a.captain.id }), "member_in_team");

  const rep = a.members.find((m) => !m.isCaptain);
  await rejects(game.mod("select_representative", { teamId: a.id, memberId: b.captain.id }), "member_not_in_team");
  for (const team of teams) {
    const chosen = team.id === a.id ? rep : team.captain;
    await game.mod("select_representative", { teamId: team.id, memberId: chosen.id });
  }
  const startId = randomUUID();
  await Promise.all([game.mod("start_battle", {}, startId), game.mod("start_battle", {}, startId),
    game.mod("start_battle", {}, startId)]);
  const counts = Object.fromEntries((await players(game)).map((m) => [m.id, m.battles]));
  assert.deepEqual(ids.map((id) => counts[id]).reduce((s, n) => s + n, 0), 2, "um incremento por representante");
  assert.equal(counts[rep.id], 1);
  assert.equal(counts[b.captain.id], 1);

  const order = [a.id, b.id];
  await game.mod("record_battle", { ranking: order, playOrder: order });
  await game.mod("register_combo", { teamId: a.id, power: "blue" });
  const seen = await spyFor(game.moderator, game, a.id, 7);
  assert.deepEqual(await spyFor(game.moderator, game, a.id, 7), { ...seen, repeated: true });
  await rejects(spyFor(game.moderator, game, a.id, 8), "spy_already_used");
  await rejects(spyFor(game.moderator, game, b.id, 8), "spy_not_authorized");
  assert.deepEqual(await manualSpies(game.moderator, game),
    [{ teamId: a.id, round: 1, number: 7, kind: seen.kind, amount: seen.amount }]);
  await rejects(manualSpies(outsider.moderator, game), "not_member");
  await rejects(spyFor(outsider.moderator, game, a.id, 7), "not_member");

  // Nada do conteúdo vai para o estado público nem para o aviso.
  const screen = (await game.join("", "screen")).user;
  for (const user of [game.moderator, screen]) {
    const state = await game.snapshot(user);
    assert.ok(state.cases.every((c) => c.kind === null && c.amount === null));
    assert.deepEqual(state.history.find((e) => e.type === "spy_used").data, { teamId: a.id });
  }
  await rejects(manualSpies(screen, game), "moderator_only");
  await rejects(spyFor(screen, game, a.id, 7), "moderator_only");
  const notices = await game.admin("select payload from realtime.messages where topic = $1", [`dominacao:${game.roomId}`]);
  assert.ok(notices.every((n) => Object.keys(n.payload).join() === "revision"));

  await game.mod("close_preparation");
  await rejects(game.mod("pick_case", { teamId: b.id, number: 3 }), "not_your_turn");
  await game.mod("pick_case", { teamId: a.id, number: 7 });
  await rejects(game.mod("pick_case", { teamId: b.id, number: 7 }), "case_unavailable");
  await game.mod("pick_case", { teamId: b.id, number: 3 });
  const history = (await game.snapshot()).history.find((e) => e.type === "pick_case");
  assert.equal(history.data.byModerator, true);
  await game.mod("reveal");
  await game.mod("open_review");
  await game.mod("confirm_payment");
  const { room, teams: balances } = await game.snapshot();
  assert.equal(room.bank + balances.reduce((s, t) => s + t.balance, 0), 600);
});

test("quem tem aparelho não é controlado pela moderação nem tem a espionagem exposta", async () => {
  const game = await createGame(db, 2);
  const m1 = await addManual(game, "Sem 1");
  const m2 = await addManual(game, "Sem 2");
  const [phoneCaptain] = game.players;
  await game.mod("form_teams", { captainIds: [phoneCaptain.id, m1] });
  const teams = await teamsOf(game);
  const device = teams.find((t) => t.captain.id === phoneCaptain.id);
  const manual = teams.find((t) => t.captain.id === m1);
  const factory = { name: "Fábrica", model: "castelo", background: "festa-uva", ready: true };

  await rejects(game.mod("set_factory", { ...factory, teamId: device.id }), "captain_has_device");
  // Um participante não controla outra equipe: o `teamId` dele é ignorado.
  await game.command(phoneCaptain.user, "set_factory", { ...factory, name: "Minha", teamId: manual.id });
  const state = await game.snapshot();
  assert.deepEqual(state.teams.map((t) => [t.id, t.name]).sort(),
    [[device.id, "Minha"], [manual.id, ""]].sort());
  const mate = game.players[1];
  await rejects(game.command(mate.user, "set_factory", { ...factory, teamId: manual.id }), "captain_only");

  await game.mod("set_factory", { ...factory, teamId: manual.id });
  await game.mod("set_economy", { total: 600, initialPerTeam: 20 });
  await game.mod("start_match");
  await rejects(game.mod("select_representative", { teamId: device.id, memberId: device.captain.id }),
    "captain_has_device");
  await game.command(phoneCaptain.user, "select_representative", { memberId: phoneCaptain.id });
  await game.mod("select_representative", { teamId: manual.id, memberId: m1 });
  await game.mod("start_battle");
  const order = [device.id, manual.id];
  await game.mod("record_battle", { ranking: order, playOrder: order });
  await game.mod("register_combo", { teamId: device.id, power: "blue" });
  await rejects(spyFor(game.moderator, game, device.id, 5), "captain_has_device");
  await call(db, phoneCaptain.user, "dc_spy", [game.roomId, 5]);
  assert.deepEqual(await manualSpies(game.moderator, game), [], "a consulta do celular não aparece para a moderação");
  assert.deepEqual(await call(db, game.moderator, "dc_my_spies", [game.roomId]), []);

  // Passando a liderança a um cadastro manual, a consulta antiga continua privada.
  const heir = (await teamsOf(game)).find((t) => t.id === device.id).members.find((m) => m.manual);
  if (heir) {
    await game.mod("set_captain", { teamId: device.id, memberId: heir.id });
    assert.deepEqual(await manualSpies(game.moderator, game), []);
    await rejects(spyFor(game.moderator, game, device.id, 5), "spy_not_authorized");
  }
  await game.mod("close_preparation");
  await rejects(game.mod("pick_case", { teamId: manual.id, number: 1 }), "not_your_turn");
  assert.ok(m2);
});

test("apagar a sala leva os cadastros manuais junto", async () => {
  const { game } = await manualRoom(4, 2);
  assert.deepEqual(await call(db, game.moderator, "dc_delete_room", [game.roomId]), { ok: true, repeated: false });
  const [{ n }] = await game.admin("select count(*)::int as n from dominacao.members where room_id = $1", [game.roomId]);
  assert.equal(n, 0);
  assert.deepEqual(await call(db, game.moderator, "dc_room_gone", [game.code]), { gone: true, wasMember: true });
  assert.deepEqual(await call(db, randomUUID(), "dc_room_gone", [game.code]), { gone: true, wasMember: false });
});
