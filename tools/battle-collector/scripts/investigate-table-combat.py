"""Read-only H7TU7N raw log index. Outputs are offline forensic evidence, not game input."""
from __future__ import annotations
import collections, hashlib, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SAMPLE = ROOT / 'data/live-test/saved-games/20261024-013639-h7tu7n'
OUT = ROOT / 'outputs/table-combat-2026-10-24-log-forensics.raw-index.json'
WATCH = {'HEALTH','DAMAGE','ARMOR','PLAYER_LEADERBOARD_PLACE','PLAYER_ID','CONTROLLER',
         'BACON_COMBAT_PHASE_HERO','TRANSIENT_ENTITY','COPIED_FROM_ENTITY_ID',
         'USE_LEADERBOARD_AS_SPAWN_ORIGIN','ZONE','PLAYSTATE','HERO_ENTITY',
         'NEXT_OPPONENT_PLAYER_ID','BACON_CURRENT_COMBAT_PLAYER_ID','LAST_AFFECTED_BY',
         'BACON_PLAYER_DEAD','DEAD','CANT_BE_DESTROYED','IMMUNE','BACON_WON_LAST_COMBAT',
         'DAMAGE_DEALT_TO_HERO_LAST_TURN','OPPONENT_SIDE_GHOSTLY','1640','2029'}

def entid(value, gameid):
    if value == 'GameEntity': return gameid
    if value.isdecimal(): return int(value)
    m = re.search(r'\bid=(\d+)\b', value)
    if m: return int(m[1])
    if value == 'PinkYuDeer#5929': return 20
    if value == '梵妮莎·范克里夫': return 21

def main():
    entities, hero_defs, player_defs, events, creates, rounds, boundaries = {}, [], [], [], [], [], []
    cur, gameid, segment, turn, lineno = None, None, 0, 0, 0
    tags_count = collections.Counter()

    def state(e, full=False):
        ts=e.get('tags', {})
        keep = set(ts) if full else WATCH | {'CARDTYPE','ATK','ENTITY_ID','PLAYER_TECH_LEVEL','BACON_DUMMY_PLAYER'}
        return {'id':e['id'], 'card':e.get('card'), 'name':e.get('name'),
                'tags': {k:v for k,v in ts.items() if k in keep},
                'tagSources':{k:v for k,v in e.get('tagSources',{}).items() if k in keep} if full else {}}

    def finish():
        nonlocal cur
        if cur is not None:
            e=entities[cur]
            if e['tags'].get('CARDTYPE') == 'HERO':
                hero_defs.append({'line':e['definitionLine'],'time':e['definitionTime'],'segment':segment,
                                  'turn':turn,'round':(turn+1)//2,'definition':e['definition'], **state(e, True)})
            elif e['definition'] == 'player':
                player_defs.append({'line':e['definitionLine'],'time':e['definitionTime'],'segment':segment,
                                    'turn':turn,'round':(turn+1)//2,**state(e, True)})
        cur=None

    for lineno, raw in enumerate((SAMPLE / 'Power.log').open(encoding='utf-8-sig'), 1):
        m=re.match(r'D (\S+) GameState\.DebugPrintPower\(\) -\s*(.*)',raw)
        if not m: continue
        time, body=m.groups()
        cont = re.fullmatch(r'tag=(\S+) value=(.*?)\s*',body)
        if cont and cur is not None:
            k,v=cont.groups(); tags_count[k]+=1
            entities[cur]['tags'][k]=v
            entities[cur]['tagSources'][k]={'line':lineno,'time':time,'kind':'definition'}
            if cur == gameid and k == 'TURN': turn=int(v)
            continue
        finish()
        if body == 'CREATE_GAME':
            entities={}; gameid=None; segment+=1; turn=0
            creates.append({'line':lineno,'time':time,'segment':segment})
            continue
        m=re.match(r'GameEntity EntityID=(\d+)',body)
        p=re.match(r'Player EntityID=(\d+) PlayerID=(\d+)',body)
        f=re.match(r'(FULL_ENTITY|SHOW_ENTITY) - (Creating ID=(\d+)|Updating (.*?)) CardID=(\S*)',body)
        if m or p or f:
            if m: eid=gameid=int(m[1]); card=None; name='GameEntity'; definition='game'
            elif p: eid=int(p[1]); card=None; name=None; definition='player'
            else:
                eid=int(f[3]) if f[3] else entid(f[4],gameid)
                card=f[5]; definition=f[1] + ('_creating' if f[3] else '_updating')
                nm=re.search(r'entityName=(.*?) id=',f[4] or '')
                name=nm[1] if nm else None
            if eid is None: continue
            old=entities.get(eid,{})
            entities[eid]={'id':eid,'card':card or old.get('card'),'name':name or old.get('name'),
                           'tags': {} if definition in {'game','player','FULL_ENTITY_creating'} else dict(old.get('tags',{})),
                           'tagSources': {} if definition in {'game','player','FULL_ENTITY_creating'} else dict(old.get('tagSources',{})),
                           'definitionLine':lineno,'definitionTime':time,'definition':definition}
            if p: entities[eid]['tags']['PLAYER_ID']=p[2]
            cur=eid
            continue
        m=re.match(r'TAG_CHANGE Entity=(.*?) tag=(\S+) value=(.*?)\s*$',body)
        if not m: continue
        ref,k,v=m.groups(); tags_count[k]+=1; eid=entid(ref,gameid)
        if eid is None: continue
        e=entities.setdefault(eid,{'id':eid,'tags':{},'tagSources':{}})
        old=e['tags'].get(k)
        e['tags'][k]=v
        e['tagSources'][k]={'line':lineno,'time':time,'kind':'tag_change'}
        if eid == gameid and k == 'TURN':
            turn=int(v)
            rounds.append({'line':lineno,'time':time,'turn':turn,'round':(turn+1)//2,
                           'phase':'recruit' if turn%2 else 'combat','segment':segment})
            boundaries.append({**rounds[-1], 'heroes':[state(h) for h in entities.values() if h['tags'].get('CARDTYPE')=='HERO' and h['tags'].get('PLAYER_ID') and (h['tags'].get('USE_LEADERBOARD_AS_SPAWN_ORIGIN')=='1' or h['id']==102)]})
        if e['tags'].get('CARDTYPE') in {'HERO','PLAYER'} or k in {'NEXT_OPPONENT_PLAYER_ID','BACON_CURRENT_COMBAT_PLAYER_ID','PLAYSTATE'}:
            events.append({'line':lineno,'time':time,'segment':segment,'turn':turn,'round':(turn+1)//2,
                           'tag':k,'old':old,'value':v,**state(e)})
    finish()
    result={'method':'GameState.DebugPrintPower only; PowerTaskList duplicates excluded; 1-based source lines; definitions are snapshots, never transitions',
            'source':str(SAMPLE),'creates':creates,'rounds':rounds,'heroDefinitions':hero_defs,'playerDefinitions':player_defs,'boundaries':boundaries,'events':events,
            'allTags':dict(tags_count)}
    OUT.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    selected_facts(result)
    print(json.dumps({'output':str(OUT),'segments':segment,'heroDefinitions':len(hero_defs),'events':len(events)},ensure_ascii=False))

def selected_facts(index):
    raw = {name:(SAMPLE/name).read_text(encoding='utf-8-sig').splitlines() for name in ('Power.log','Zone.log')}
    def refs(lines, file='Power.log'):
        out=[]
        for n in lines:
            s=raw[file][n-1]
            r={'file':file,'line':n,'time':s.split()[1],'text':s}
            m=re.search(r'tag=(\S+) value=(\S+)',s)
            if m: r.update(tag=m[1],value=m[2])
            out.append(r)
        return out
    def defs(segment, eid):
        return next(h for h in index['heroDefinitions'] if h['segment']==segment and h['id']==eid)
    def drefs(segment, eid, keys=('PLAYER_ID','HEALTH','DAMAGE','ARMOR','PLAYER_LEADERBOARD_PLACE')):
        d=defs(segment,eid)
        return refs([d['line']]+[d['tagSources'][k]['line'] for k in keys if k in d['tagSources']])
    def state(segment,eid):
        d=defs(segment,eid); t=d['tags']
        return {'entityId':eid,'playerId':int(t['PLAYER_ID']),'health':int(t['HEALTH'])-int(t.get('DAMAGE',0)),
                'maxHealth':int(t['HEALTH']),'damage':int(t.get('DAMAGE',0)),'armor':int(t.get('ARMOR',0)),
                'placement':int(t.get('PLAYER_LEADERBOARD_PLACE',0)),'time':d['time'],'sourceRefs':drefs(segment,eid)}
    gap10=['R10 TURN=20 / combat-start / hero attack was not logged; scheduled pair is not reciprocal battle telemetry.',
           'Damage is the net persistent-state change between adjacent restored rounds; missing interval could hide armor/heal/self-damage. Do not equate this source with GameRoundHistory.']
    p2r10=drefs(6,188)+drefs(7,188)+refs([249283,310832,310834,249385,310950,310938])
    p5r10=drefs(6,143)+drefs(7,143)+refs([249283,310832,310834,310950])
    p8r10=drefs(6,160)+drefs(7,160)+refs([249283,310832,310834,310950])
    r11pair=refs([362674,369357,369363,373106,373109,373110,373111,373129,373130,373132,373133,375399,376015])+refs([181894,181895],'Zone.log')
    r11p2=refs([336821,362674,373241,373278,376015])+drefs(7,188)
    r11p6=refs([362674,373280,376015])+drefs(7,173)
    r12pair=refs([376008,376068,450623,450980,450983,450984,450985,450991,460079,460083,460085,460093,464784,464899,465112])+drefs(8,219)+refs([234685,234686],'Zone.log')
    r13pair=refs([535523,538816,538820,538822,538790,538791,547715,547719,547720,547721,547739,547740,547742,547743,547813,550466])+drefs(8,239)
    def battle(round, players, damage, killed, confidence, kind, sources, limits=(), **more):
        return {'round':round,'playerIds':players,'damageTaken':{str(k):v for k,v in damage.items()},
                'killedPlayerIds':killed,'confidence':confidence,'evidenceKind':kind,'sourceRefs':sources,
                'limitations':list(limits),**more}
    battles=[
      battle(10,[7,2],{7:None,2:None},[],'bounded_inference','scheduled_pair_and_adjacent_round_net_loss',p2r10,gap10,
             inferredWinnerPlayerId=7,pairingStatus='scheduled_only',netStateLoss={'7':0,'2':15}),
      battle(10,[5],{5:None},[],'bounded_inference','adjacent_round_net_loss_opponent_unknown',p5r10,gap10,
             opponentPlayerId=None,killerPlayerId=None,netStateLoss={'5':15},candidateKilledPlayerIds=[5]),
      battle(10,[8],{8:None},[],'bounded_inference','adjacent_round_net_loss_opponent_unknown',p8r10,gap10,
             opponentPlayerId=None,netStateLoss={'8':15}),
      battle(11,[7,8],{7:0,8:15},[8],'direct','hero_attack_and_persistent_settlement',r11pair,
             ['Combat copy resets after removal are excluded; permanent entity160 is the death confirmation.'],killerPlayerId=7),
      battle(11,[2],{2:None},[2],'direct_state_transition','persistent_lethal_transition_opponent_unknown',r11p2,
             ['No explicit remote pairing was found; damage=10 HP +5 armor, not just DAMAGE-tag delta10.'],
             opponentPlayerId=None,killerPlayerId=None,conditionalOpponentCandidates=[1,4],netStateLoss={'2':15},
             amountEvidence='state_delta_observed_in_combat_settlement',damageCause='no_remote_hero_attack_or_history_row'),
      battle(11,[6],{6:None},[6],'direct_state_transition','persistent_lethal_transition_opponent_unknown',r11p6,
             ['No explicit remote pairing was found. Candidate set assumes standard solo one-to-one combat.'],
             opponentPlayerId=None,killerPlayerId=None,conditionalOpponentCandidates=[1,4],netStateLoss={'6':15},
             amountEvidence='state_delta_observed_in_combat_settlement',damageCause='no_remote_hero_attack_or_history_row'),
      battle(12,[7,4],{7:None,4:None},[],'bounded_inference','numeric_combat_pair_and_next_round_net_loss',r12pair,
             ['Actual pair 7/4 is direct numeric evidence; lethal settlement and29damage are inferred across CREATE.',
              'No hero attack or direct permanent entity219 DAMAGE transition was recorded;29is24HP loss plus5armor.'],
             inferredKillerPlayerId=7,inferredWinnerPlayerId=7,netStateLoss={'7':0,'4':29},candidateKilledPlayerIds=[4]),
      battle(12,[1],{1:None},[],'unknown','opponent_and_combat_result_not_recorded',drefs(7,239)+drefs(8,239),
             ['HP21/armor0 persists; this cannot establish a ghost opponent, tie, win, or actual combat damage.'],
             opponentPlayerId=None,netStateLoss=0),
      battle(13,[7,1],{7:0,1:30},[1],'direct','hero_attack_and_persistent_settlement',r13pair,
             ['Persistent entity239 confirms death; removed combat copies are excluded.'],killerPlayerId=7),
    ]
    deaths=[]
    def death(pid, rnd, killer, kind, sources, confidence='direct', limits=(), **more):
        deaths.append({'playerId':pid,'deathRound':rnd,'killerPlayerId':killer,'deathEvidenceKind':kind,
                       'confidence':confidence,'sourceRefs':sources,'limitations':list(limits),**more})
    death(3,None,None,'adjacent_round_boundary_and_numeric_local_pair',drefs(5,256)+drefs(6,256)+refs([241486,246989])+refs([122445,122446],'Zone.log'),
          'bounded_inference',['R9 hero attack was not observed; public history is a separate source handled outside this report.'],
          candidateDeathRound=9,roundWindow=[9,10],inferredKillerPlayerId=7)
    death(5,None,None,'adjacent_round_boundary_alive_to_dead',p5r10,'bounded_inference',
          ['Observed alive8HP inR10; restored dead-7HP atR11 MAIN_START_TRIGGERS; numeric tag2029=10 is corroborating raw data only, its semantic name is not asserted.',
           'The lethal transition and wall-clock instant are absent; a gap reaching recruit cannot exclude early-recruit self-damage.'],
          candidateDeathRound=10,roundWindow=[10,11])
    death(2,11,None,'persistent_lethal_transition',r11p2,settledLethalLine=373278,firstNonpositiveEffectivePoolLine=373241)
    death(6,11,None,'persistent_lethal_transition',r11p6)
    death(8,11,7,'hero_attack_and_persistent_lethal_transition',r11pair)
    death(4,None,None,'actual_pair_combat_start_to_next_recruit_lethal_boundary',r12pair,'bounded_inference',
          ['Combat starts at10HP+5armor; restored R13 hero is-14HP. No direct lethal attack line; earlyR13 recruit is in the gap.'],
          inferredKillerPlayerId=7,candidateDeathRound=12,roundWindow=[12,13])
    death(1,13,7,'hero_attack_and_persistent_lethal_transition',r13pair)
    mappings=[]
    for pid,eid in [(1,239),(2,188),(3,256),(4,219),(5,143),(6,173),(7,102),(8,160)]:
        d=defs(8,eid)
        mappings.append({'playerId':pid,'persistentHeroEntityId':eid,'heroCardId':d['card'],
                         'sourceRefs':drefs(8,eid,('PLAYER_ID','USE_LEADERBOARD_AS_SPAWN_ORIGIN','COPIED_FROM_ENTITY_ID'))})
    selected={
      'schemaVersion':1,'match':'H7TU7N','roomId':'29123d6c-0408-4e58-95f4-8577e556b68a',
      'gameUuid':'e39403f3-302b-4926-bdad-53b7fcfaf470',
      'identitySource':'outputs/current-match-2026-10-24-server-investigation.md (canonical Hearthstone gameUuid; roomId is the website room UUID)',
      'provenance':{'kind':'offline_raw_log_forensics','historical':True,'afterTheFact':True,'notOriginallyUploaded':True,
                    'gameRoundHistory':False,'networkCalls':0,'productionEdits':0},
      'sourceDirectory':str(SAMPLE.relative_to(ROOT)).replace('\\','/'),
      'sourceFiles':[{'file':name,'bytes':(SAMPLE/name).stat().st_size,'sha256':hashlib.sha256((SAMPLE/name).read_bytes()).hexdigest()}
                     for name in ('Power.log','Zone.log','offline-parsed.events.jsonl')],
      'playerHeroMappings':mappings,'recoveredBattles':battles,'recoveredDeaths':deaths,
      'boundaryStates':{str(rnd):[state(segment,eid) for eid in (239,188,256,219,143,173,102,160)]
                        for rnd,segment in [(10,6),(11,7),(13,8)]},
      'unknowns':[
        {'round':10,'field':'all_remote_pairings_including_ghost','value':None},
        {'round':10,'playerId':5,'field':'killer','value':None},
        {'round':11,'playerId':2,'field':'killer','value':None},
        {'round':11,'playerId':6,'field':'killer','value':None},
        {'round':12,'playerId':1,'field':'opponent_and_result','value':None}],
      'searchAudit':{
        'powerEmitters':'GameState chosen for chronological state; PowerTaskList inspected separately for missing persistent HP/armor/damage transitions.',
        'remoteNextOpponentTagsFound':0,'heroDiedLastCombatTagsFound':0,
        'lastAffectedBy':'Permanent remote hero values are stale initial source IDs; combat-copy16974/20502 explicitly point102.',
        'damageDealtToHeroLastTurn':'Only local player early R5/R6, no tail evidence.',
        'zone':'Numeric id20/id21 mappings independently bind the local combat sides; leaderboard state values at CREATE are in Power only.',
        'missingCombatTurns':[20],'missingHeroAttackRounds':[9,10,12]},
      'checklist':[
        {'done':True,'requirement':'Search Power and Zone directly for actual all-table persistent HP/armor/damage, ranks, opponents and death tags.'},
        {'done':True,'requirement':'Separate combat copies, restoration snapshots, actual transitions and inferred boundaries.'},
        {'done':True,'requirement':'Record exact 1-based lines/times and player mappings.'},
        {'done':True,'requirement':'Provide explicit unknown pairings and killer attribution instead of fabricating.'},
        {'done':True,'requirement':'Write only assigned forensic output files and optional standalone script; no service, client, DB, credential, or computer use.'}]
    }
    (ROOT/'outputs/table-combat-2026-10-24-log-forensics.json').write_text(json.dumps(selected,ensure_ascii=False,indent=2),encoding='utf-8')

if __name__ == '__main__': main()
