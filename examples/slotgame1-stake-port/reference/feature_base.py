import sys, random, time
sys.path.insert(0,'.'); sys.path.insert(0,'games/slotgame-1')
from game_config import GameConfig
from gamestate import GameState
from game_override import GameStateOverride

cfg=GameConfig(); st=GameState(cfg); st.betmode='base'; st.criteria='basegame'
# natural eligible stop tables per reel
tables=[]
for r in range(3):
    stops,weights=st._get_weighted_stops_by_reel('BASE_REELS',r,GameStateOverride.BASE_MAJOR_WINDOW_STOP_WEIGHT,trigger_only=True)
    tables.append((stops,weights))
N=int(sys.argv[1]) if len(sys.argv)>1 else 10000
sumw=0.0; resp=0; grand=0; full=0; raw_sum=0.0
t0=time.time()
for i in range(N):
    st.reset_book()
    stops=[random.choices(tables[r][0],weights=tables[r][1],k=1)[0] for r in range(3)]
    st.reelstrip_id='BASE_REELS'; st.reelstrip=cfg.reels['BASE_REELS']
    st._build_board_from_reel_positions(stops, emit_event=False)
    if not st.has_hold_and_win_trigger(): raise RuntimeError('not trigger')
    bonus=st.run_hold_and_win_bonus()
    sumw+=bonus; resp+=sum(1 for e in st.book.events if e['type']=='holdAndWinRespin')
    end=next(e for e in st.book.events if e['type']=='holdAndWinEnd')
    if end.get('sideSunBank',0)>0: grand+=1
    if st.is_bonus_grid_full(end['bonusGrid']): full+=1
print({'N':N,'mean':sumw/N,'respins':resp/N,'grand':grand/N,'full':full/N,'seconds':time.time()-t0})
