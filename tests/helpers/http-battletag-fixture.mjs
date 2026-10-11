// Engine-only rule fixtures may use nicknames. A fixture that proceeds through
// real HTTP write boundaries fills in those identities before making requests.
export function prepareHttpBattleTags(engine, actors) {
  for (const actor of actors.filter(Boolean)) {
    const current = engine.session(actor.token);
    if (!current.name.includes('#')) engine.updateSessionIdentity(actor.token, { name: `${current.name}#1000` });
    Object.assign(actor, engine.session(actor.token));
  }
}
