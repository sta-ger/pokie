import sys, time
sys.path.insert(0,'.'); sys.path.insert(0,'games/slotgame-1')
from game_config import GameConfig
from gamestate import GameState
mode=sys.argv[1]; N=int(sys.argv[2]) if len(sys.argv)>2 else 20000
cfg=GameConfig(); st=GameState(cfg); st.betmode=mode
bm=next(b for b in cfg.bet_modes if b.get_name()==mode); st.criteria=bm.get_distributions()[0].get_criteria()
sumw=0.0; resp=0; grand=0; full=0; mult=0
t0=time.time()
for i in range(N):
    st.reset_book(); st.draw_buy_bonus_trigger_board(emit_event=False)
    if not st.has_hold_and_win_trigger(): raise RuntimeError('not trigger')
    bonus=st.run_hold_and_win_bonus(); sumw+=bonus
    resp+=sum(1 for e in st.book.events if e['type']=='holdAndWinRespin')
    end=next(e for e in st.book.events if e['type']=='holdAndWinEnd')
    if end.get('sideSunBank',0)>0: grand+=1
    if st.is_bonus_grid_full(end['bonusGrid']): full+=1
    mult+=sum(1 for e in st.book.events if e['type']=='holdAndWinRespin' and e.get('multipliedPositions'))
print({'mode':mode,'N':N,'mean':sumw/N,'respins':resp/N,'grand':grand/N,'full':full/N,'multipliedRespins':mult/N,'seconds':time.time()-t0})
