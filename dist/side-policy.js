// Board orientation identifies the favored color. The rule is independent of
// playing style; the legacy asymmetric style keeps its original behavior too.
export function isWeakenedSide(turn, orientation, { favorBottom = false, style = 'objective' } = {}) {
  return (favorBottom || style === 'sabotage-top') && turn !== orientation;
}

export function weakSideSearch(profile) {
  return { skill: 20, time: Math.max(450, profile.time), depth: Math.max(10, profile.depth), multiPV: 40 };
}
