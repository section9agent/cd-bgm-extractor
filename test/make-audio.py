# Makes original test songs and test announcements (no real disc content).
import numpy as np, subprocess, sys, os, json, wave
R=37800; out=sys.argv[1]; os.makedirs(out,exist_ok=True); rng=np.random.default_rng(7)
N=lambda m:440*2**((m-69)/12)
def song(i,sec):
    bpm=rng.integers(78,132); b=60/bpm; n=int(sec*R); L=np.zeros(n); Rr=np.zeros(n); root=rng.integers(45,57); prog=[[0,3,7,10],[5,8,12,15],[3,7,10,14],[-2,2,5,9]] if i%2 else [[0,4,7,11],[9,12,16,19],[5,9,12,16],[7,11,14,17]]
    def add(t,d,f,g,shape,pan=0):
        a=int(t*R); m=min(int(d*R),n-a)
        if m<=0:return
        x=np.arange(m)/R; e=np.minimum(1,x/0.01)*np.exp(-x*shape[1])*np.minimum(1,(m/R-x)/0.02)
        s={'sin':np.sin(2*np.pi*f*x),'saw':sum(np.sin(2*np.pi*f*k*x)/k for k in range(1,7)),'ep':np.sin(2*np.pi*f*x+1.5*np.exp(-3*x)*np.sin(2*np.pi*f*2*x))}[shape[0]]*e*g
        L[a:a+m]+=s*(1-pan); Rr[a:a+m]+=s*(1+pan)
    bar=0;t=0
    while t<sec:
        ch=prog[bar%4]
        for k,c in enumerate(ch): add(t,4*b,N(root+12+c),.07,('saw' if i%3==0 else 'ep',.6),.3*(-1)**k)
        for q in range(8): add(t+q*b/2,b*.45,N(root-12+ch[0]),.16,('sin',2))
        for q in range(8):
            if rng.random()<.6: add(t+q*b/2,b*.8,N(root+24+ch[rng.integers(4)]),.09,('ep',3),.4)
        if bar>1:
            for q in range(4):
                a=int((t+q*b)*R); m=min(6000,n-a)
                if m>0:
                    x=np.arange(m)/R; k=(np.sin(2*np.pi*(50*x+20*(1-np.exp(-30*x))/3))*np.exp(-12*x)*.35 if q%2==0 else rng.standard_normal(m)*np.exp(-25*x)*.12); L[a:a+m]+=k;Rr[a:a+m]+=k
        t+=4*b;bar+=1
    if i%4==1: # a stop inside the song
        a=int(sec*.55*R); L[a:a+int(.45*R)]=0; Rr[a:a+int(.45*R)]=0
    f=int((6 if i%3 else 1.2)*R); e=np.ones(n); e[-f:]=np.linspace(1,0,f)**2; return np.stack([L*e,Rr*e],1)*.8
ann=["Attention shoppers. For the next thirty minutes, visit our bakery for two loaves for the price of one. Thank you for shopping with us.",
"Good afternoon, and welcome. Our store will be closing in fifteen minutes. Please bring your final purchases to the checkout.",
"Did you know? You can now pay your bill at the customer service desk, on level two. Ask any member of staff for details.",
"This week only. Garden furniture is half price in our outdoor department. While stocks last."]
def speech(i):
    f=f'{out}/tmp.wav'; subprocess.run(['espeak-ng','-v',['en-gb','en-us+f3','en-us+m3','en-gb+f2'][i%4],'-s',str(150+i%4*8),'-w',f,ann[i%4]],check=True)
    w=wave.open(f); x=np.frombuffer(w.readframes(w.getnframes()),'<i2')/32768; r=w.getframerate(); m=int(len(x)*R/r); y=np.interp(np.arange(m)*r/R,np.arange(len(x)),x)*.6; os.remove(f)
    if i%3==2: # chime first
        t=np.arange(int(1.2*R))/R; c=(np.sin(2*np.pi*660*t)+(t>.4)*np.sin(2*np.pi*523*t))*np.exp(-3*(t%.4))*.2; y=np.concatenate([c,y])
    return np.stack([y,y],1)
man=[]
def save(name,x):
    y=np.clip(x*32767,-32768,32767).astype('<i2'); w=wave.open(f'{out}/{name}.wav','wb'); w.setnchannels(2);w.setsampwidth(2);w.setframerate(R);w.writeframes(y.tobytes());w.close(); man.append(dict(name=name,seconds=len(x)/R))
for i in range(24): save(f'song{i:02d}',song(i,float(rng.uniform(65,150))))
for i in range(8): save(f'ann{i}',speech(i))
json.dump(man,open(f'{out}/list.json','w'))
