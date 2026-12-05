export function teamFinalists({ teams, players }) {
  const leaders = teams.filter(team => team.count > 0 && team.rank === 1);
  const names = new Set(leaders.map(team => team.name));
  return { teams: leaders, players: leaders.length > 1 ? players.filter(player => names.has(player.team)) : [] };
}
