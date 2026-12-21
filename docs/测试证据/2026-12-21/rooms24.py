import subprocess,sys,time,json,secrets,httpx
from concurrent.futures import ThreadPoolExecutor
from websockets.sync.client import connect
def test_rooms():
    base='127.0.0.1:18766/api/v1/'
    server=subprocess.Popen([sys.executable,'-m','uvicorn','backend.main:app','--host','127.0.0.1','--port','18766','--log-level','warning'])
    sockets=[]
    c=httpx.Client(base_url='http://'+base,trust_env=False,timeout=10)
    def api(token,path,data=None,method=None):
        r=c.request(method or ('GET' if data is None else 'POST'),path,headers={'Authorization':'Bearer '+token} if token else {},json=data)
        assert r.status_code==200,(path,r.status_code,r.text[:100])
        return r.json()['data']
    def listen(path,token):
        w=connect('ws://'+base+'ws/'+path[:-1],open_timeout=5)
        sockets.append(w)
        w.send(token)
        assert json.loads(w.recv(timeout=5))['event']=='member.online'
        return w
    try:
        for i in range(100):
            assert server.poll() is None
            try:
                c.get('ping')
                break
            except httpx.ConnectError: time.sleep(.1)
        groups=[]
        for _ in range(3):
            users=[api('','auth/register',dict(username=secrets.token_hex(6),password='12345678'))['token'] for n in range(8)]
            s=api(users[0],'rooms',dict(budget=200,max_members=8,count=4))
            path='rooms/'+str(s['id'])+'/'
            for u in users[1:]: s=api(u,'rooms/join',dict(invite_code=s['invite_code']))
            assert len(s['members'])==8
            groups.append((users,path,[listen(path,u) for u in users]))
        print('3 rooms x 8 online')
        def run(group):
            users,path,ws=group
            times=[]
            for n in range(10):
                start=time.perf_counter()
                s=api(users[0],path+'conditions',dict(per_person_budget=40+n,taste=['偏辣']),'PUT')
                for w in ws:
                    while True:
                        m=json.loads(w.recv(timeout=5))
                        assert m['room_id']==s['id']
                        if m['event']=='room.changed': break
                    assert m['snapshot_version']==s['snapshot_version']
                assert api(users[1],path+'snapshot')['plan_version']==s['plan_version']
                times.append(time.perf_counter()-start)
            print(path,'max broadcast + snapshot ms',round(max(times)*1000,2))
            assert max(times)<=2
            ws[1].close()
            s=api(users[0],path+'vote-rounds',dict(plan_version=s['plan_version']))
            def vote(u):
                return api(u,path+'votes/me',dict(plan_version=s['plan_version'],round_id=s['round_id'],plan_id=1),'PUT')
            with ThreadPoolExecutor(7) as pool: list(pool.map(vote,users[:1]+users[2:]))
            start=time.perf_counter()
            listen(path,users[1])
            r=api(users[1],path+'snapshot')
            elapsed=time.perf_counter()-start
            print(path,'reconnect ms',round(elapsed*1000,2),'votes',len(r['votes']))
            assert elapsed<=5 and len(r['votes'])==7 and r['plan_version']==s['plan_version']
        with ThreadPoolExecutor(3) as pool: list(pool.map(run,groups))
    finally:
        for w in sockets: w.close()
        c.close()
        server.terminate()
        server.wait(10)
