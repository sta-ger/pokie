import sys, json, time
sys.path.insert(0,'.'); sys.path.insert(0,'games/slotgame-1')
from game_config import GameConfig
from game_override import GameStateOverride
cfg=GameConfig(); strips=cfg.reels['BASE_REELS']; paylines=cfg.paylines; paytable=cfg.paytable

def window(strip,stop): return [strip[(stop+r)%len(strip)] for r in range(3)]
def eligible(r,w):
    if r==1: return 'A' in w
    return any(s in ('R','J1','J2','J3') for s in w)
def table(r,forced):
    stops=[]; weights=[]; total=0.0
    for stop in range(len(strips[r])):
        w=window(strips[r],stop); e=eligible(r,w)
        if forced and not e: continue
        weight=(0.03 if forced else 0.178) if 'J3' in w else 1.0
        if not forced and e: weight*=0.84
        total+=weight; stops.append(stop); weights.append(total)
    return stops,weights,total
def lines(vis):
    total=0.0
    for lid,rows in paylines.items():
        syms=[vis[r][rows[r]] for r in range(3)]
        if syms[0]==syms[1]==syms[2]: total+=paytable.get((3,syms[0]),0.0)
    return total
def enumerate_(forced):
    ts=[table(r,forced) for r in range(3)]
    rtp=0.0; hit=0.0; n=0; mx=0.0
    for i,s0 in enumerate(ts[0][0]):
        w0=ts[0][1][i]-(ts[0][1][i-1] if i else 0)
        for j,s1 in enumerate(ts[1][0]):
            w1=ts[1][1][j]-(ts[1][1][j-1] if j else 0)
            for k,s2 in enumerate(ts[2][0]):
                w2=ts[2][1][k]-(ts[2][1][k-1] if k else 0)
                p=(w0/ts[0][2])*(w1/ts[1][2])*(w2/ts[2][2])
                vis=[window(strips[0],s0),window(strips[1],s1),window(strips[2],s2)]
                win=lines(vis); rtp+=p*win; hit+=p*(1 if win>0 else 0); n+=1; mx=max(mx,win)
    return {'rtp':rtp,'hit':hit,'max':mx,'count':n}
def trig_rate():
    ts=[table(r,False) for r in range(3)]
    probs=[]
    for r in range(3):
        s=0.0
        for i,stop in enumerate(ts[r][0]):
            w=ts[r][1][i]-(ts[r][1][i-1] if i else 0)
            if eligible(r,window(strips[r],stop)): s+=w
        probs.append(s/ts[r][2])
    return probs, probs[0]*probs[1]*probs[2]
t0=time.time(); print(json.dumps({'base':enumerate_(False),'forced':enumerate_(True),'trigger':trig_rate(),'seconds':time.time()-t0}))
