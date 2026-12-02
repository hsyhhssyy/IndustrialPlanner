// AI-CORRECTION 2026-10-26：GPU 与 CPU 使用一致物理评分；提案选择保持 beta1/2，不恢复后续覆盖组动作和软间距。
// AI-CORRECTION 2026-11-06：分区组合增加区域偏好和区域内提案；关闭分区时保留原随机轨迹，与 CPU 共用数值协议。
// 每工作组一条独立退火链；64 个 invocation 合作评分，链内状态保存在 workgroup。
// 这是候选生成器：端口重分配、环境、供电和 Dense 验收仍由 CPU 的完整规则决定。
// AI-CORRECTION 2026-10-10：环境、供电、固定设备及真实夹具掩码已纳入代理评分；完整验收仍独立执行。
// geometry / edges 的固定布局由 CompactLayoutSearch.layoutBatch 生成；每条链只写自己的 output。
// 连通标签最多传播 128 轮，保守误拒只损失搜索机会，不构成最终合法性判定。
// AI-CORRECTION 2026-10-10：按格数提供完备上限并提前收敛，与 CPU 自由空间连通分量保持一致。
@group(0) @binding(0) var<storage,read> p:array<i32>;
@group(0) @binding(1) var<storage,read> geometry:array<i32>;
@group(0) @binding(2) var<storage,read> edges:array<i32>;
@group(0) @binding(3) var<storage,read> pairs:array<i32>;
@group(0) @binding(4) var<storage,read> initial:array<i32>;
@group(0) @binding(5) var<storage,read_write> output:array<i32>;
var<workgroup> config:array<i32,10>;
var<workgroup> pose:array<vec3<i32>,64>;
var<workgroup> previousPose:array<vec3<i32>,64>;
var<workgroup> bestPose:array<vec3<i32>,64>;
var<workgroup> sums:array<f32,64>;
var<workgroup> regions:array<atomic<u32>,4900>;
var<workgroup> changed:atomic<u32>;
var<workgroup> stable:u32;
var<workgroup> randomState:u32;
var<workgroup> age:u32;
var<workgroup> chosen:i32;
var<workgroup> saved:vec3<i32>;
var<workgroup> current:f32;
var<workgroup> best:f32;
fn rnd()->u32 {
  var x=randomState;
  x=x^(x<<13u);
  x=x^(x>>17u);
  x=x^(x<<5u);
  randomState=x;
  return x;
}
fn dim(n:i32,field:i32)->i32{
  return geometry[(n*4+pose[n].z)*80+field];
}
// 2026-11-29：与 layout-backend.ts 的手摆刚体字段共用根坐标和旋转域。
const GROUP_X=8;
const GROUP_Y=9;
const GROUP_MIN_X=10;
const GROUP_MIN_Y=11;
const GROUP_MAX_X=12;
const GROUP_MAX_Y=13;
const GROUP_ALLOWED=14;
const GROUP_MEMBER=15;
const GROUP_LEADER=16;

fn proposeManualGroup(node:i32,n:i32){
  let savedTurn=(pose[node].z-dim(node,GROUP_MEMBER)+5)%4;
  let base=node*4*80;
  let savedFrame=base+savedTurn*80;
  var root=pose[node].xy-vec2<i32>(geometry[savedFrame+GROUP_X],geometry[savedFrame+GROUP_Y]);
  var turn=savedTurn;
  if(rnd()%5u==0u){
    let requested=i32(rnd()%4u);
    if(geometry[base+requested*80+GROUP_ALLOWED]!=0){ turn=requested; }
  }
  let frame=base+turn*80;
  let minimum=vec2<i32>(geometry[frame+GROUP_MIN_X],geometry[frame+GROUP_MIN_Y]);
  let maximum=vec2<i32>(geometry[frame+GROUP_MAX_X],geometry[frame+GROUP_MAX_Y]);
  if(rnd()%4u==0u){
    let x=i32(rnd()%u32(maximum.x-minimum.x+1));
    let y=i32(rnd()%u32(maximum.y-minimum.y+1));
    root=minimum+vec2<i32>(x,y);
  } else {
    let dx=i32(rnd()%7u)-3;
    let dy=i32(rnd()%7u)-3;
    root=clamp(root+vec2<i32>(dx,dy),minimum,maximum);
  }
  for(var member=0;member<n;member++){
    let data=(member*4+turn)*80;
    let memberTurn=geometry[data+GROUP_MEMBER];
    if(memberTurn==0){ continue; }
    let point=root+vec2<i32>(geometry[data+GROUP_X],geometry[data+GROUP_Y]);
    pose[member]=vec3<i32>(point,(turn+memberTurn-1)%4);
  }
}

fn manualGroupChanged()->bool {
  let node=dim(0,GROUP_LEADER)-1;
  if(node<0){ return false; }
  return any(pose[node]!=bestPose[node]);
}

fn inside(q:vec2<i32>,n:i32)->bool{
  let a=pose[n];
  return q.x>=a.x&&q.y>=a.y&&q.x<a.x+dim(n,0)&&q.y<a.y+dim(n,1);
}
fn endpoint(e:i32,destination:bool,outside:bool)->vec2<i32>{
  let o=e*40;
  let n=edges[o+select(0,1,destination)];
  let r=pose[n].z;
  let k=o+8+select(0,16,destination)+r*4+select(2,0,outside);
  return pose[n].xy+vec2<i32>(edges[k],edges[k+1]);
}
// 2026-10-11：与 warehousePortViolations 使用相同的共边连通与整边覆盖语义。
fn warehouseViolations()->i32 {
  let rule=dim(0,73);
  if(rule==0){ return 0; }
  var result=array<i32,3>(0,0,0);
  if(rule==1){
    for(var kind=0;kind<3;kind++){
      var labels:array<i32,64>;
      var count=0;
      for(var i=0;i<p[0];i++){
        labels[i]=-1;
        if(dim(i,72)>0&&(kind==0||dim(i,72)==kind)){ labels[i]=i; count++; }
      }
      for(var i=0;i<p[0];i++){ for(var j=0;j<i;j++){
        if(labels[i]<0||labels[j]<0||labels[i]==labels[j]){ continue; }
        let a=pose[i].xy; let b=pose[j].xy;
        let adjacent=((a.x+dim(i,0)==b.x||b.x+dim(j,0)==a.x)&&min(a.y+dim(i,1),b.y+dim(j,1))>max(a.y,b.y))
          ||((a.y+dim(i,1)==b.y||b.y+dim(j,1)==a.y)&&min(a.x+dim(i,0),b.x+dim(j,0))>max(a.x,b.x));
        if(adjacent){
          let old=labels[i]; let next=labels[j];
          for(var k=0;k<p[0];k++){ if(labels[k]==old){ labels[k]=next; } }
          count--;
        }
      } }
      result[kind]=max(0,count-1);
    }
    return min(result[0],result[1]+result[2]);
  }
  var total=0;
  for(var i=0;i<p[0];i++){ if(dim(i,72)>0){ total++; } }
  if(total==0){ return 1; }
  var best=100000;
  for(var side=0;side<4;side++){
    if(dim(0,74)>0&&side!=dim(0,74)-1){ continue; }
    var intervals:array<vec2<i32>,64>; var count=0;
    for(var i=0;i<p[0];i++){
      if(dim(i,72)==0||dim(i,2)!=side){ continue; }
      let start=select(pose[i].x,pose[i].y,side%2==1);
      intervals[count]=vec2<i32>(start,start+select(dim(i,0),dim(i,1),side%2==1)); count++;
    }
    for(var i=1;i<count;i++){
      let value=intervals[i]; var j=i;
      loop { if(j==0){ break; } if(intervals[j-1].x<=value.x){ break; } intervals[j]=intervals[j-1]; j--; }
      intervals[j]=value;
    }
    var penalty=total-count; var end=0;
    for(var i=0;i<count;i++){ penalty+=abs(intervals[i].x-end); end=intervals[i].y; }
    penalty+=abs(select(p[2],p[3],side%2==1)-end);
    best=min(best,penalty);
  }
  return best;
}
fn score(lane:u32)->f32{
  var cost=0.0;
  let n=p[0];
  let width=p[2];
  let height=p[3];
  for(var i=i32(lane);i<n;i+=64){
    let a=pose[i];
    let w=dim(i,0);
    let h=dim(i,1);
    cost+=f32(max(0,-a.x)+max(0,-a.y)+max(0,a.x+w-width)+max(0,a.y+h-height))*10000.0;
    // AI-REMOVED 2026-10-11:
    // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
    // Trigger: 用户要求允许中心放置且全部出口堵死。
    // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
    // Replacement: None
    // Risk: 旧任务必须重新验收；Human Review: Required。
    // Original code:
    // for(var k=0;k<dim(i,5);k++){
    //   let point=pose[i].xy+vec2<i32>(dim(i,8+k*2),dim(i,9+k*2));
    //   for(var j=0;j<=i;j++){
    //     let count=select(dim(j,5),k,j==i);
    //     for(var previous=0;previous<count;previous++){
    //       if(all(point==pose[j].xy+vec2<i32>(dim(j,8+previous*2),dim(j,9+previous*2)))){ cost+=10000.0; }
    //     }
    //   }
    //   for(var j=0;j<n;j++){
    //     if(inside(point,j)&&(dim(i,56+k)==3||(dim(j,4)&1)!=0)){
    //       cost+=10000.0;
    //     }
    //   }
    // }

    for(var j=0;j<i;j++) {
      let b=pose[j];
      let overlap=max(0,min(a.x+w,b.x+dim(j,0))-max(a.x,b.x))*max(0,min(a.y+h,b.y+dim(j,1))-max(a.y,b.y));
      if(pairs[i*n+j]==0){
        cost+=f32(overlap)*10000.0;
      }
      let radius=dim(i,41);
      if(radius>0&&dim(i,42)==dim(j,42)&&a.x-radius<b.x+dim(j,0)&&b.x<a.x+w+radius&&a.y-radius<b.y+dim(j,1)&&b.y<a.y+h+radius){
        cost+=100000.0;
      }
    }
    for(var gas=0;gas<2;gas++){
      let required=select(dim(i,43),dim(i,49),gas==1);
      if(required==0){ continue; }
      var distance=1000000;
      for(var j=0;j<n;j++){
        let offset=select(44,50,gas==1);
        if((gas==1&&dim(j,48)!=required)||(gas==0&&dim(j,46)==0)){ continue; }
        let rx=pose[j].x+dim(j,offset); let ry=pose[j].y+dim(j,offset+1);
        let rw=dim(j,offset+2); let rh=dim(j,offset+3);
        var d=max(0,max(rx-a.x-w+1,a.x-rx-rw+1))+max(0,max(ry-a.y-h+1,a.y-ry-rh+1));
        if(gas==1){ d=max(0,rx-a.x)+max(0,ry-a.y)+max(0,a.x+w-rx-rw)+max(0,a.y+h-ry-rh); }
        distance=min(distance,d);
      }
      cost+=f32(select(distance,100,distance==1000000))*10000.0;
    }
  }
  for(var e=i32(lane);e<p[1];e+=64){
    let o=e*40;
    let source=edges[o];
    let destination=edges[o+1];
    let kind=edges[o+2];
    let a=endpoint(e,false,true);
    let b=endpoint(e,true,true);
    let ac=endpoint(e,false,false);
    let bc=endpoint(e,true,false);
    let direct=edges[o+3]==0&&all(a==bc)&&all(b==ac)&&edges[o+5]!=0;
    let distance=abs(a.x-b.x)+abs(a.y-b.y);
    cost+=f32(max(distance,edges[o+3]-1)*edges[o+4])*10.0;
    cost+=f32(max(0,edges[o+3]-distance-1))*3000.0;
    if(!direct){
      cost+=f32(max(0,-a.x)+max(0,-a.y)+max(0,a.x+1-width)+max(0,a.y+1-height)+max(0,-b.x)+max(0,-b.y)+max(0,b.x+1-width)+max(0,b.y+1-height))*10000.0;
      for(var i=0;i<n;i++){
        if((dim(i,4)&kind)!=0){
          if(inside(a,i)){
            cost+=10000.0;
          }
          if(inside(b,i)){
            cost+=10000.0;
          }
        }
      }
      for(var f=0;f<e;f++){
        if(edges[f*40+2]!=kind){
          continue;
        }
        let c=endpoint(f,false,true);
        let d=endpoint(f,true,true);
        // 2026-10-21：与 CPU 和完整布局裁判一致，同格正交端口不产生争格惩罚。
        let cc=endpoint(f,false,false);
        let dc=endpoint(f,true,false);
        if((all(a==c)&&((a.x!=ac.x)==(c.x!=cc.x)))||(all(a==d)&&((a.x!=ac.x)==(d.x!=dc.x)))){
          cost+=10000.0;
        }
        if((all(b==c)&&((b.x!=bc.x)==(c.x!=cc.x)))||(all(b==d)&&((b.x!=bc.x)==(d.x!=dc.x)))){
          cost+=10000.0;
        }
      }
    }
  }
  if(lane==0u){
    var warehouse=array<i32,4>(0,0,0,0);
    var belts=array<i32,4>(0,0,0,0);
    for(var i=0;i<n;i++){
      let side=dim(i,2);
      let kind=dim(i,3);
      if(side>=0&&dim(i,75)>0&&((dim(i,75)-1)&(1<<u32(side)))==0){ cost+=10000.0; }
      if(side>=0){
        if(kind==1){
          warehouse[side]++;
        }
        if(kind==2){
          belts[side]++;
        }
      }
    }
    let masks=array<i32,13>(0,1,2,4,8,3,6,12,9,7,14,13,11);
    let count=select(select(13,9,p[7]==2),5,p[7]==1);
    // AI-REMOVED 2026-10-10: 布尔罚分没有逐口修复梯度。
    // Reason: 恢复逐口迁移的评分方向，与 CPU 评分一致。
    // Trigger: 存取面停滞；Evidence: boundary-stagnation-probe.json。
    // Replacement: 与 plannerBusConflictCount 相同的逐口距离；Risk: 轨迹变化；Human Review: Required。
    // Original code:
    // var allowed=false;
    // for(var k=0;k<count;k++){ if((masks[k]&warehouse)==warehouse&&(masks[k]&belts)==0){ allowed=true; } }
    // if(!allowed){ cost+=10000.0; }
    var bestConflicts=n;
    for(var k=0;k<count;k++){
      let allowed=select(15,dim(0,76)-1,dim(0,76)>0);
      let combinations=select(8191,dim(0,77)-1,dim(0,77)>0);
      if((masks[k]&allowed)!=masks[k]||(combinations&(1<<u32(k)))==0){ continue; }
      var conflicts=0;
      for(var side=0;side<4;side++){ conflicts+=select(warehouse[side],belts[side],(masks[k]&(1<<u32(side)))!=0); }
      bestConflicts=min(bestConflicts,conflicts);
    }
    cost+=f32(bestConflicts+warehouseViolations())*10000.0;
  }
  return cost;
}
fn label(x:i32,y:i32,width:i32,height:i32)->u32 {
  if(x<0||y<0||x>=width||y>=height){
    return 0u;
  }
  return atomicLoad(&regions[y*width+x]);
}
fn adjacent(point:vec2<i32>,direction:i32)->vec2<i32>{
  switch direction{
    case 0:{
      return point+vec2<i32>(0,-1);
    }
    case 1:{
      return point+vec2<i32>(1,0);
    }
    case 2:{
      return point+vec2<i32>(0,1);
    }
    default:{
      return point+vec2<i32>(-1,0);
    }
  }
}
fn connections(lane:u32,n:i32,edgeCount:i32,width:i32,height:i32)->f32 {
  var cost=0.0;
  for(var kind=1;kind<=2;kind++){
    for(var cell=i32(lane);cell<width*height;cell+=64){
      let point=vec2<i32>(cell%width,cell/width);
      var blocked=false;
      // 2026-10-21：高位保留端口运输轴，低 24 位为连通标签，与 CPU 共用编码。
      var reservedAxes=0u;
      for(var i=0;i<n;i++){
        if((dim(i,4)&kind)!=0&&inside(point,i)){
          blocked=true;
          break;
        }
        // AI-REMOVED 2026-10-11:
        // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
        // Trigger: 用户要求允许中心放置且全部出口堵死。
        // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
        // Replacement: None
        // Risk: 旧任务必须重新验收；Human Review: Required。
        // Original code:
        // for(var k=0;k<dim(i,5);k++){
        //   if((dim(i,56+k)&kind)!=0&&all(point==pose[i].xy+vec2<i32>(dim(i,8+k*2),dim(i,9+k*2)))){
        //     blocked=true;
        //   }
        // }

      }
      for(var e=0;e<edgeCount;e++){
        if(edges[e*40+2]!=kind){ continue; }
        for(var side=0;side<2;side++){
          let outside=endpoint(e,side==1,true);
          if(all(point==outside)){
            reservedAxes|=select(0x1000000u,0x2000000u,outside.x!=endpoint(e,side==1,false).x);
          }
        }
      }
      atomicStore(&regions[cell],select(reservedAxes|u32(cell+1),0u,blocked));
    }
    workgroupBarrier();
    for(var round=0;round<width*height;round++){
      if(lane==0u){
        atomicStore(&changed,0u);
      }
      workgroupBarrier();
      for(var cell=i32(lane);cell<width*height;cell+=64){
        let old=atomicLoad(&regions[cell]);
        if(old==0u){
          continue;
        }
        let point=vec2<i32>(cell%width,cell/width);
        var value=old&0xffffffu;
        for(var d=0;d<4;d++){
          let q=adjacent(point,d);
          let next=label(q.x,q.y,width,height);
          if(next>0u&&((old|next)&(1u<<(24u+u32(d%2))))==0u){
            value=min(value,next&0xffffffu);
          }
        }
        let nextValue=(old&0xff000000u)|value;
        if(nextValue<atomicMin(&regions[cell],nextValue)){
          atomicStore(&changed,1u);
        }
      }
      workgroupBarrier();
      if(lane==0u){
        stable=atomicLoad(&changed);
      }
      if(workgroupUniformLoad(&stable)==0u){
        break;
      }
    }
    for(var e=i32(lane);e<edgeCount;e+=64){
      let o=e*40;
      if(edges[o+2]!=kind){
        continue;
      }
      let a=endpoint(e,false,true);
      let b=endpoint(e,true,true);
      let direct=edges[o+3]==0&&all(a==endpoint(e,true,false))&&all(b==endpoint(e,false,false))&&edges[o+5]!=0;
      if(direct||abs(a.x-b.x)+abs(a.y-b.y)<=1){
        continue;
      }
      var connected=false;
      for(var ad=0;ad<4;ad++){
        let ap=adjacent(a,ad);
        let al=label(ap.x,ap.y,width,height)&0xffffffu;
        if(al==0u){
          continue;
        }
        for(var bd=0;bd<4;bd++){
          let bp=adjacent(b,bd);
          if(al==(label(bp.x,bp.y,width,height)&0xffffffu)){
            connected=true;
          }
        }
      }
      if(!connected){
        cost+=10000.0;
      }
    }
    workgroupBarrier();
  }
  return cost;
}
@compute @workgroup_size(64) fn main(@builtin(local_invocation_index) lane:u32,@builtin(workgroup_id) group:vec3<u32>){
  if(lane==0u){
    for(var i=0;i<10;i++){
      config[i]=p[i];
    }
  }
  let configuration=workgroupUniformLoad(&config);
  let n=configuration[0];
  let steps=configuration[4];
  let id=group.x;
  for(var i=i32(lane);i<n;i+=64){
    var offset=i*3;
    if(i32(id)<configuration[9]){ offset=n*3+i32(id)*(n*3+2)+2+i*3; }
    pose[i]=vec3<i32>(initial[offset],initial[offset+1],initial[offset+2]);
    bestPose[i]=pose[i];
  }
  if(lane==0u){
    randomState=(u32(p[5])+id*747796405u+2891336453u)|1u;
    age=0u;
    if(i32(id)<configuration[9]){ randomState=u32(initial[n*3+i32(id)*(n*3+2)]); age=u32(initial[n*3+i32(id)*(n*3+2)+1]); }
    best=1e30;
    current=1e30;
  }
  workgroupBarrier();
  for(var step=-1;step<steps;step++){
    if(step>=0&&lane==0u){
      for(var i=0;i<n;i++){
        previousPose[i]=pose[i];
      }
      var movable:array<i32,64>; var focused:array<i32,64>;
      var movableCount=0; var focusedCount=0;
      for(var node=0;node<n;node++){
        if(dim(node,40)!=0){ continue; }
        movable[movableCount]=node; movableCount++;
        if(dim(node,7)!=0){ focused[focusedCount]=node; focusedCount++; }
      }
      chosen=0;
      if(movableCount>0){
        var useFocus=false;
        if(focusedCount>0){ useFocus=rnd()%100u<65u; }
        if(useFocus){ chosen=focused[rnd()%u32(focusedCount)]; }
        else { chosen=movable[rnd()%u32(movableCount)]; }
      }
      saved=pose[chosen];
      if(dim(chosen,40)==0&&dim(chosen,GROUP_MEMBER)!=0){
        proposeManualGroup(chosen,n);
      } else if(dim(chosen,40)==0){
      var a=saved;
      if(rnd()%5u==0u){
        a.z=i32(rnd()%4u);
      }
      pose[chosen]=a;
      let w=dim(chosen,0);
      let h=dim(chosen,1);
      if(rnd()%4u==0u){
        a.x=i32(rnd()%u32(max(1,p[2]-w+1)));
        a.y=i32(rnd()%u32(max(1,p[3]-h+1)));
      }
      else{
        a.x=clamp(a.x+i32(rnd()%7u)-3,0,max(0,p[2]-w));
        a.y=clamp(a.y+i32(rnd()%7u)-3,0,max(0,p[3]-h));
      }
      if(rnd()%3u==0u){
        for(var offset=0;offset<configuration[1];offset++){
          let e=i32((rnd()+u32(offset))%u32(configuration[1]));
          let startNode=edges[e*40];
          let endNode=edges[e*40+1];
          if(startNode!=chosen&&endNode!=chosen){
            continue;
          }
          let other=endpoint(e,startNode==chosen,true);
          let otherCell=endpoint(e,startNode==chosen,false);
          let shift=other-otherCell;
          let portOffset=e*40+8+select(0,16,endNode==chosen);
          var local=vec2<i32>(0,0);
          for(var turn=0;turn<4;turn++){
            let k=portOffset+turn*4;
            let out=vec2<i32>(edges[k],edges[k+1]);
            let cell=vec2<i32>(edges[k+2],edges[k+3]);
            if(all(out-cell==-shift)){
              a.z=turn;
              local=cell;
              break;
            }
          }
          pose[chosen].z=a.z;
          let gap=max(edges[e*40+3],select(1,0,edges[e*40+5]!=0))+i32(rnd()%3u);
          a.x=other.x+shift.x*gap-local.x;
          a.y=other.y+shift.y*gap-local.y;
          break;
        }
      }
      if(rnd()%8u==0u){
        let partner=i32(rnd()%u32(n));
        if(dim(partner,40)==0&&dim(partner,GROUP_MEMBER)==0){
          let old=pose[partner];
          pose[partner]=vec3<i32>(saved.xy,old.z);
          a.x=old.x;
          a.y=old.y;
        }
      }
      // AI-REMOVED 2026-10-10: 旋转后的旧 w/h 会把边界设备锚到错误位置。
      // Trigger: CPU/GPU 对齐；Evidence: 端口对齐可改变 a.z。
      // Replacement: 下方全节点 snap 使用当前朝向；Risk: Low；Human Review: Required。
      //       let side=dim(chosen,2);
      //       if(side==0){
      //         a.y=0;
      //       }
      //       if(side==1){
      //         a.x=p[2]-w;
      //       }
      //       if(side==2){
      //         a.y=p[3]-h;
      //       }
      //       if(side==3){
      //         a.x=0;
      //       }
      pose[chosen]=a;
      for(var child=0;child<n;child++){
        if(dim(child,6)==chosen+1&&dim(child,40)==0&&dim(child,GROUP_MEMBER)==0){
          let old=previousPose[child];
          let dx=old.x-saved.x;
          let dy=old.y-saved.y;
          let turn=(a.z-saved.z+4)%4;
          let pw=geometry[(chosen*4+saved.z)*80];
          let ph=geometry[(chosen*4+saved.z)*80+1];
          let cw=geometry[(child*4+old.z)*80];
          let ch=geometry[(child*4+old.z)*80+1];
          var point=vec2<i32>(dx,dy);
          if(turn==1){
            point=vec2<i32>(ph-dy-ch,dx);
          }
          if(turn==2){
            point=vec2<i32>(pw-dx-cw,ph-dy-ch);
          }
          if(turn==3){
            point=vec2<i32>(dy,pw-dx-cw);
          }
          pose[child]=vec3<i32>(a.xy+point,(old.z+turn)%4);
        }
      }
      }
    }
    if(step>=0&&lane==0u&&dim(chosen,40)==0){
      for(var node=0;node<n;node++){
        if(dim(node,40)!=0||dim(node,GROUP_MEMBER)!=0){ continue; }
        if(dim(node,72)>0&&dim(node,74)>0){
          let required=dim(node,74)-1;
          for(var turn=0;turn<4;turn++){ if(geometry[(node*4+turn)*80+2]==required){ pose[node].z=turn; break; } }
        }
        let allowed=select(15,dim(node,75)-1,dim(node,75)>0);
        if(dim(node,2)>=0&&(allowed&(1<<u32(dim(node,2))))==0){
          for(var turn=0;turn<4;turn++){
            let start=(node*4+turn)*80;
            let edge=geometry[start+2];
            if(edge>=0&&(allowed&(1<<u32(edge)))!=0&&geometry[start]<=p[2]&&geometry[start+1]<=p[3]){ pose[node].z=turn; break; }
          }
        }
        let side=dim(node,2);
        if(side<0){
          continue;
        }
        var a=pose[node];
        let w=dim(node,0);
        let h=dim(node,1);
        a.x=clamp(a.x,0,max(0,p[2]-w));
        a.y=clamp(a.y,0,max(0,p[3]-h));
        if(side==0){
          a.y=0;
        }
        if(side==1){
          a.x=p[2]-w;
        }
        if(side==2){
          a.y=p[3]-h;
        }
        if(side==3){
          a.x=0;
        }
        pose[node]=a;
      }
    }
    workgroupBarrier();
    sums[lane]=score(lane);
    if(configuration[8]!=0){
      sums[lane]+=connections(lane,n,configuration[1],configuration[2],configuration[3]);
    }
    workgroupBarrier();
    var stride=32u;
    loop{
      if(lane<stride){
        sums[lane]+=sums[lane+stride];
      }
      workgroupBarrier();
      if(stride==1u){
        break;
      }
      stride/=2u;
    }
    if(lane==0u){
      let cost=sums[0];
      if(cost<best||(cost==best&&manualGroupChanged())){
        best=cost;
        for(var i=0;i<n;i++){
          bestPose[i]=pose[i];
        }
      }
      let temperature=max(10.0,f32(p[6])*(1.0-f32(age%4096u)/4096.0));
      if(cost<=current||f32(rnd())/4294967296.0<exp((current-cost)/temperature)){
        current=cost;
      }
      else if(step>=0){
        for(var i=0;i<n;i++){
          pose[i]=previousPose[i];
        }
      }
      if(step>=0){ age++; }
    }
    workgroupBarrier();
  }
  let offset=i32(id)*(n*6+3);
  for(var i=i32(lane);i<n;i+=64){
    let a=bestPose[i];
    output[offset+1+i*3]=a.x;
    output[offset+2+i*3]=a.y;
    output[offset+3+i*3]=a.z;
    output[offset+n*3+3+i*3]=pose[i].x;
    output[offset+n*3+4+i*3]=pose[i].y;
    output[offset+n*3+5+i*3]=pose[i].z;
  }
  if(lane==0u){
    output[offset]=i32(best);
    output[offset+n*3+1]=i32(randomState);
    output[offset+n*3+2]=i32(age);
  }
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 1624a03b9321876764ce8d56675448954897df66e0ecc5c4012c340f1497a2b3。
// Replacement: src/blueprint-planner/layout-search.wgsl 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/layout-search.wgsl):
// // 每工作组一条独立退火链；64 个 invocation 合作评分，链内状态保存在 workgroup。
// // 这是候选生成器：端口重分配、环境、供电和 Dense 验收仍由 CPU 的完整规则决定。
// // AI-CORRECTION 2026-10-10：环境、供电、固定设备及真实夹具掩码已纳入代理评分；完整验收仍独立执行。
// // geometry / edges 的固定布局由 CompactLayoutSearch.layoutBatch 生成；每条链只写自己的 output。
// // 连通标签最多传播 128 轮，保守误拒只损失搜索机会，不构成最终合法性判定。
// // AI-CORRECTION 2026-10-10：按格数提供完备上限并提前收敛，与 CPU 自由空间连通分量保持一致。
// @group(0) @binding(0) var<storage,read> p:array<i32>;
// @group(0) @binding(1) var<storage,read> geometry:array<i32>;
// @group(0) @binding(2) var<storage,read> edges:array<i32>;
// @group(0) @binding(3) var<storage,read> pairs:array<i32>;
// @group(0) @binding(4) var<storage,read> initial:array<i32>;
// @group(0) @binding(5) var<storage,read_write> output:array<i32>;
// var<workgroup> config:array<i32,10>;
// var<workgroup> pose:array<vec3<i32>,64>;
// var<workgroup> previousPose:array<vec3<i32>,64>;
// var<workgroup> bestPose:array<vec3<i32>,64>;
// var<workgroup> sums:array<f32,64>;
// var<workgroup> regions:array<atomic<u32>,4900>;
// var<workgroup> changed:atomic<u32>;
// var<workgroup> stable:u32;
// var<workgroup> randomState:u32;
// var<workgroup> age:u32;
// var<workgroup> chosen:i32;
// var<workgroup> saved:vec3<i32>;
// var<workgroup> current:f32;
// var<workgroup> best:f32;
// fn rnd()->u32 {
//   var x=randomState;
//   x=x^(x<<13u);
//   x=x^(x>>17u);
//   x=x^(x<<5u);
//   randomState=x;
//   return x;
// }
// fn dim(n:i32,field:i32)->i32{
//   return geometry[(n*4+pose[n].z)*80+field];
// }
// fn inside(q:vec2<i32>,n:i32)->bool{
//   let a=pose[n];
//   return q.x>=a.x&&q.y>=a.y&&q.x<a.x+dim(n,0)&&q.y<a.y+dim(n,1);
// }
// fn endpoint(e:i32,destination:bool,outside:bool)->vec2<i32>{
//   let o=e*40;
//   let n=edges[o+select(0,1,destination)];
//   let r=pose[n].z;
//   let k=o+8+select(0,16,destination)+r*4+select(2,0,outside);
//   return pose[n].xy+vec2<i32>(edges[k],edges[k+1]);
// }
// // 2026-10-11：与 warehousePortViolations 使用相同的共边连通与整边覆盖语义。
// fn warehouseViolations()->i32 {
//   let rule=dim(0,73);
//   if(rule==0){ return 0; }
//   var result=array<i32,3>(0,0,0);
//   if(rule==1){
//     for(var kind=0;kind<3;kind++){
//       var labels:array<i32,64>;
//       var count=0;
//       for(var i=0;i<p[0];i++){
//         labels[i]=-1;
//         if(dim(i,72)>0&&(kind==0||dim(i,72)==kind)){ labels[i]=i; count++; }
//       }
//       for(var i=0;i<p[0];i++){ for(var j=0;j<i;j++){
//         if(labels[i]<0||labels[j]<0||labels[i]==labels[j]){ continue; }
//         let a=pose[i].xy; let b=pose[j].xy;
//         let adjacent=((a.x+dim(i,0)==b.x||b.x+dim(j,0)==a.x)&&min(a.y+dim(i,1),b.y+dim(j,1))>max(a.y,b.y))
//           ||((a.y+dim(i,1)==b.y||b.y+dim(j,1)==a.y)&&min(a.x+dim(i,0),b.x+dim(j,0))>max(a.x,b.x));
//         if(adjacent){
//           let old=labels[i]; let next=labels[j];
//           for(var k=0;k<p[0];k++){ if(labels[k]==old){ labels[k]=next; } }
//           count--;
//         }
//       } }
//       result[kind]=max(0,count-1);
//     }
//     return min(result[0],result[1]+result[2]);
//   }
//   var total=0;
//   for(var i=0;i<p[0];i++){ if(dim(i,72)>0){ total++; } }
//   if(total==0){ return 1; }
//   var best=100000;
//   for(var side=0;side<4;side++){
//     if(dim(0,74)>0&&side!=dim(0,74)-1){ continue; }
//     var intervals:array<vec2<i32>,64>; var count=0;
//     for(var i=0;i<p[0];i++){
//       if(dim(i,72)==0||dim(i,2)!=side){ continue; }
//       let start=select(pose[i].x,pose[i].y,side%2==1);
//       intervals[count]=vec2<i32>(start,start+select(dim(i,0),dim(i,1),side%2==1)); count++;
//     }
//     for(var i=1;i<count;i++){
//       let value=intervals[i]; var j=i;
//       loop { if(j==0){ break; } if(intervals[j-1].x<=value.x){ break; } intervals[j]=intervals[j-1]; j--; }
//       intervals[j]=value;
//     }
//     var penalty=total-count; var end=0;
//     for(var i=0;i<count;i++){ penalty+=abs(intervals[i].x-end); end=intervals[i].y; }
//     penalty+=abs(select(p[2],p[3],side%2==1)-end);
//     best=min(best,penalty);
//   }
//   return best;
// }
// fn score(lane:u32)->f32{
//   var cost=0.0;
//   let n=p[0];
//   let width=p[2];
//   let height=p[3];
//   for(var i=i32(lane);i<n;i+=64){
//     let a=pose[i];
//     let w=dim(i,0);
//     let h=dim(i,1);
//     cost+=f32(max(0,-a.x)+max(0,-a.y)+max(0,a.x+w-width)+max(0,a.y+h-height))*10000.0;
//     // AI-REMOVED 2026-10-11:
//     // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//     // Trigger: 用户要求允许中心放置且全部出口堵死。
//     // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//     // Replacement: None
//     // Risk: 旧任务必须重新验收；Human Review: Required。
//     // Original code:
//     // for(var k=0;k<dim(i,5);k++){
//     //   let point=pose[i].xy+vec2<i32>(dim(i,8+k*2),dim(i,9+k*2));
//     //   for(var j=0;j<=i;j++){
//     //     let count=select(dim(j,5),k,j==i);
//     //     for(var previous=0;previous<count;previous++){
//     //       if(all(point==pose[j].xy+vec2<i32>(dim(j,8+previous*2),dim(j,9+previous*2)))){ cost+=10000.0; }
//     //     }
//     //   }
//     //   for(var j=0;j<n;j++){
//     //     if(inside(point,j)&&(dim(i,56+k)==3||(dim(j,4)&1)!=0)){
//     //       cost+=10000.0;
//     //     }
//     //   }
//     // }
//
//     for(var j=0;j<i;j++) {
//       let b=pose[j];
//       let overlap=max(0,min(a.x+w,b.x+dim(j,0))-max(a.x,b.x))*max(0,min(a.y+h,b.y+dim(j,1))-max(a.y,b.y));
//       if(pairs[i*n+j]==0){
//         cost+=f32(overlap)*10000.0;
//         let gap=min(dim(i,75),dim(j,75));
//         let dx=max(0,max(a.x-b.x-dim(j,0),b.x-a.x-w));
//         let dy=max(0,max(a.y-b.y-dim(j,1),b.y-a.y-h));
//         cost+=f32(max(0,gap-dx)*max(0,gap-dy))*500.0;
//       }
//       let radius=dim(i,41);
//       if(radius>0&&dim(i,42)==dim(j,42)&&a.x-radius<b.x+dim(j,0)&&b.x<a.x+w+radius&&a.y-radius<b.y+dim(j,1)&&b.y<a.y+h+radius){
//         cost+=100000.0;
//       }
//     }
//     for(var gas=0;gas<2;gas++){
//       let required=select(dim(i,43),dim(i,49),gas==1);
//       if(required==0){ continue; }
//       var distance=1000000;
//       for(var j=0;j<n;j++){
//         let offset=select(44,50,gas==1);
//         if((gas==1&&dim(j,48)!=required)||(gas==0&&dim(j,46)==0)){ continue; }
//         let rx=pose[j].x+dim(j,offset); let ry=pose[j].y+dim(j,offset+1);
//         let rw=dim(j,offset+2); let rh=dim(j,offset+3);
//         var d=max(0,max(rx-a.x-w+1,a.x-rx-rw+1))+max(0,max(ry-a.y-h+1,a.y-ry-rh+1));
//         if(gas==1){ d=max(0,rx-a.x)+max(0,ry-a.y)+max(0,a.x+w-rx-rw)+max(0,a.y+h-ry-rh); }
//         distance=min(distance,d);
//       }
//       cost+=f32(select(distance,100,distance==1000000))*10000.0;
//     }
//   }
//   for(var e=i32(lane);e<p[1];e+=64){
//     let o=e*40;
//     let source=edges[o];
//     let destination=edges[o+1];
//     let kind=edges[o+2];
//     let a=endpoint(e,false,true);
//     let b=endpoint(e,true,true);
//     let ac=endpoint(e,false,false);
//     let bc=endpoint(e,true,false);
//     let direct=edges[o+3]==0&&all(a==bc)&&all(b==ac)&&edges[o+5]!=0;
//     let distance=abs(a.x-b.x)+abs(a.y-b.y);
//     cost+=f32(max(distance,edges[o+3]-1)*edges[o+4])*10.0;
//     cost+=f32(max(0,edges[o+3]-distance-1))*3000.0;
//     if(!direct){
//       cost+=f32(max(0,-a.x)+max(0,-a.y)+max(0,a.x+1-width)+max(0,a.y+1-height)+max(0,-b.x)+max(0,-b.y)+max(0,b.x+1-width)+max(0,b.y+1-height))*10000.0;
//       for(var i=0;i<n;i++){
//         if((dim(i,4)&kind)!=0){
//           if(inside(a,i)){
//             cost+=10000.0;
//           }
//           if(inside(b,i)){
//             cost+=10000.0;
//           }
//         }
//       }
//       for(var f=0;f<e;f++){
//         if(edges[f*40+2]!=kind){
//           continue;
//         }
//         let c=endpoint(f,false,true);
//         let d=endpoint(f,true,true);
//         // 2026-10-21：与 CPU 和完整布局裁判一致，同格正交端口不产生争格惩罚。
//         let cc=endpoint(f,false,false);
//         let dc=endpoint(f,true,false);
//         if((all(a==c)&&((a.x!=ac.x)==(c.x!=cc.x)))||(all(a==d)&&((a.x!=ac.x)==(d.x!=dc.x)))){
//           cost+=10000.0;
//         }
//         if((all(b==c)&&((b.x!=bc.x)==(c.x!=cc.x)))||(all(b==d)&&((b.x!=bc.x)==(d.x!=dc.x)))){
//           cost+=10000.0;
//         }
//       }
//     }
//   }
//   if(lane==0u){
//     var warehouse=array<i32,4>(0,0,0,0);
//     var belts=array<i32,4>(0,0,0,0);
//     for(var i=0;i<n;i++){
//       let side=dim(i,2);
//       let kind=dim(i,3);
//       if(side>=0){
//         if(kind==1){
//           warehouse[side]++;
//         }
//         if(kind==2){
//           belts[side]++;
//         }
//       }
//     }
//     let masks=array<i32,13>(0,1,2,4,8,3,6,12,9,7,14,13,11);
//     let count=select(select(13,9,p[7]==2),5,p[7]==1);
//     // AI-REMOVED 2026-10-10: 布尔罚分没有逐口修复梯度。
//     // Reason: 恢复逐口迁移的评分方向，与 CPU 评分一致。
//     // Trigger: 存取面停滞；Evidence: boundary-stagnation-probe.json。
//     // Replacement: 与 plannerBusConflictCount 相同的逐口距离；Risk: 轨迹变化；Human Review: Required。
//     // Original code:
//     // var allowed=false;
//     // for(var k=0;k<count;k++){ if((masks[k]&warehouse)==warehouse&&(masks[k]&belts)==0){ allowed=true; } }
//     // if(!allowed){ cost+=10000.0; }
//     var bestConflicts=n;
//     for(var k=0;k<count;k++){
//       var conflicts=0;
//       for(var side=0;side<4;side++){ conflicts+=select(warehouse[side],belts[side],(masks[k]&(1<<u32(side)))!=0); }
//       bestConflicts=min(bestConflicts,conflicts);
//     }
//     cost+=f32(bestConflicts+warehouseViolations())*10000.0;
//   }
//   return cost;
// }
// fn label(x:i32,y:i32,width:i32,height:i32)->u32 {
//   if(x<0||y<0||x>=width||y>=height){
//     return 0u;
//   }
//   return atomicLoad(&regions[y*width+x]);
// }
// fn adjacent(point:vec2<i32>,direction:i32)->vec2<i32>{
//   switch direction{
//     case 0:{
//       return point+vec2<i32>(0,-1);
//     }
//     case 1:{
//       return point+vec2<i32>(1,0);
//     }
//     case 2:{
//       return point+vec2<i32>(0,1);
//     }
//     default:{
//       return point+vec2<i32>(-1,0);
//     }
//   }
// }
// fn connections(lane:u32,n:i32,edgeCount:i32,width:i32,height:i32)->f32 {
//   var cost=0.0;
//   for(var kind=1;kind<=2;kind++){
//     for(var cell=i32(lane);cell<width*height;cell+=64){
//       let point=vec2<i32>(cell%width,cell/width);
//       var blocked=false;
//       // 2026-10-21：高位保留端口运输轴，低 24 位为连通标签，与 CPU 共用编码。
//       var reservedAxes=0u;
//       for(var i=0;i<n;i++){
//         if((dim(i,4)&kind)!=0&&inside(point,i)){
//           blocked=true;
//           break;
//         }
//         // AI-REMOVED 2026-10-11:
//         // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//         // Trigger: 用户要求允许中心放置且全部出口堵死。
//         // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//         // Replacement: None
//         // Risk: 旧任务必须重新验收；Human Review: Required。
//         // Original code:
//         // for(var k=0;k<dim(i,5);k++){
//         //   if((dim(i,56+k)&kind)!=0&&all(point==pose[i].xy+vec2<i32>(dim(i,8+k*2),dim(i,9+k*2)))){
//         //     blocked=true;
//         //   }
//         // }
//
//       }
//       for(var e=0;e<edgeCount;e++){
//         if(edges[e*40+2]!=kind){ continue; }
//         for(var side=0;side<2;side++){
//           let outside=endpoint(e,side==1,true);
//           if(all(point==outside)){
//             reservedAxes|=select(0x1000000u,0x2000000u,outside.x!=endpoint(e,side==1,false).x);
//           }
//         }
//       }
//       atomicStore(&regions[cell],select(reservedAxes|u32(cell+1),0u,blocked));
//     }
//     workgroupBarrier();
//     for(var round=0;round<width*height;round++){
//       if(lane==0u){
//         atomicStore(&changed,0u);
//       }
//       workgroupBarrier();
//       for(var cell=i32(lane);cell<width*height;cell+=64){
//         let old=atomicLoad(&regions[cell]);
//         if(old==0u){
//           continue;
//         }
//         let point=vec2<i32>(cell%width,cell/width);
//         var value=old&0xffffffu;
//         for(var d=0;d<4;d++){
//           let q=adjacent(point,d);
//           let next=label(q.x,q.y,width,height);
//           if(next>0u&&((old|next)&(1u<<(24u+u32(d%2))))==0u){
//             value=min(value,next&0xffffffu);
//           }
//         }
//         let nextValue=(old&0xff000000u)|value;
//         if(nextValue<atomicMin(&regions[cell],nextValue)){
//           atomicStore(&changed,1u);
//         }
//       }
//       workgroupBarrier();
//       if(lane==0u){
//         stable=atomicLoad(&changed);
//       }
//       if(workgroupUniformLoad(&stable)==0u){
//         break;
//       }
//     }
//     for(var e=i32(lane);e<edgeCount;e+=64){
//       let o=e*40;
//       if(edges[o+2]!=kind){
//         continue;
//       }
//       let a=endpoint(e,false,true);
//       let b=endpoint(e,true,true);
//       let direct=edges[o+3]==0&&all(a==endpoint(e,true,false))&&all(b==endpoint(e,false,false))&&edges[o+5]!=0;
//       if(direct||abs(a.x-b.x)+abs(a.y-b.y)<=1){
//         continue;
//       }
//       var connected=false;
//       for(var ad=0;ad<4;ad++){
//         let ap=adjacent(a,ad);
//         let al=label(ap.x,ap.y,width,height)&0xffffffu;
//         if(al==0u){
//           continue;
//         }
//         for(var bd=0;bd<4;bd++){
//           let bp=adjacent(b,bd);
//           if(al==(label(bp.x,bp.y,width,height)&0xffffffu)){
//             connected=true;
//           }
//         }
//       }
//       if(!connected){
//         cost+=10000.0;
//       }
//     }
//     workgroupBarrier();
//   }
//   return cost;
// }
// @compute @workgroup_size(64) fn main(@builtin(local_invocation_index) lane:u32,@builtin(workgroup_id) group:vec3<u32>){
//   if(lane==0u){
//     for(var i=0;i<10;i++){
//       config[i]=p[i];
//     }
//   }
//   let configuration=workgroupUniformLoad(&config);
//   let n=configuration[0];
//   let steps=configuration[4];
//   let id=group.x;
//   for(var i=i32(lane);i<n;i+=64){
//     var offset=i*3;
//     if(i32(id)<configuration[9]){ offset=n*3+i32(id)*(n*3+2)+2+i*3; }
//     pose[i]=vec3<i32>(initial[offset],initial[offset+1],initial[offset+2]);
//     bestPose[i]=pose[i];
//   }
//   if(lane==0u){
//     randomState=(u32(p[5])+id*747796405u+2891336453u)|1u;
//     age=0u;
//     if(i32(id)<configuration[9]){ randomState=u32(initial[n*3+i32(id)*(n*3+2)]); age=u32(initial[n*3+i32(id)*(n*3+2)+1]); }
//     best=1e30;
//     current=1e30;
//   }
//   workgroupBarrier();
//   for(var step=-1;step<steps;step++){
//     if(step>=0&&lane==0u){
//       for(var i=0;i<n;i++){
//         previousPose[i]=pose[i];
//       }
//       var movable:array<i32,64>; var focused:array<i32,64>;
//       var movableCount=0; var focusedCount=0;
//       for(var node=0;node<n;node++){
//         if(dim(node,40)!=0){ continue; }
//         movable[movableCount]=node; movableCount++;
//         if(dim(node,7)!=0){ focused[focusedCount]=node; focusedCount++; }
//       }
//       chosen=0;
//       if(movableCount>0){
//         var useFocus=false;
//         if(focusedCount>0){ useFocus=rnd()%100u<65u; }
//         if(useFocus){ chosen=focused[rnd()%u32(focusedCount)]; }
//         else { chosen=movable[rnd()%u32(movableCount)]; }
//       }
//       // 2026-10-16：与 CPU 相同的覆盖组动作，消费者仍保留独立微调机会。
//       if(dim(chosen,49)!=0&&dim(chosen,6)!=0){
//         if(rnd()%4u!=0u&&dim(dim(chosen,6)-1,40)==0){ chosen=dim(chosen,6)-1; }
//       }
//       saved=pose[chosen];
//       if(dim(chosen,40)==0){
//       var a=saved;
//       if(rnd()%5u==0u){
//         a.z=i32(rnd()%4u);
//       }
//       pose[chosen]=a;
//       let w=dim(chosen,0);
//       let h=dim(chosen,1);
//       if(rnd()%4u==0u){
//         a.x=i32(rnd()%u32(max(1,p[2]-w+1)));
//         a.y=i32(rnd()%u32(max(1,p[3]-h+1)));
//       }
//       else{
//         a.x=clamp(a.x+i32(rnd()%7u)-3,0,max(0,p[2]-w));
//         a.y=clamp(a.y+i32(rnd()%7u)-3,0,max(0,p[3]-h));
//       }
//       if(rnd()%3u==0u){
//         for(var offset=0;offset<configuration[1];offset++){
//           let e=i32((rnd()+u32(offset))%u32(configuration[1]));
//           let startNode=edges[e*40];
//           let endNode=edges[e*40+1];
//           if(startNode!=chosen&&endNode!=chosen){
//             continue;
//           }
//           let other=endpoint(e,startNode==chosen,true);
//           let otherCell=endpoint(e,startNode==chosen,false);
//           let shift=other-otherCell;
//           let portOffset=e*40+8+select(0,16,endNode==chosen);
//           var local=vec2<i32>(0,0);
//           for(var turn=0;turn<4;turn++){
//             let k=portOffset+turn*4;
//             let out=vec2<i32>(edges[k],edges[k+1]);
//             let cell=vec2<i32>(edges[k+2],edges[k+3]);
//             if(all(out-cell==-shift)){
//               a.z=turn;
//               local=cell;
//               break;
//             }
//           }
//           pose[chosen].z=a.z;
//           let gap=max(edges[e*40+3],select(1,0,edges[e*40+5]!=0))+i32(rnd()%3u);
//           a.x=other.x+shift.x*gap-local.x;
//           a.y=other.y+shift.y*gap-local.y;
//           break;
//         }
//       }
//       if(rnd()%8u==0u){
//         let partner=i32(rnd()%u32(n));
//         if(dim(partner,40)==0){
//           let old=pose[partner];
//           pose[partner]=vec3<i32>(saved.xy,old.z);
//           a.x=old.x;
//           a.y=old.y;
//         }
//       }
//       // AI-REMOVED 2026-10-10: 旋转后的旧 w/h 会把边界设备锚到错误位置。
//       // Trigger: CPU/GPU 对齐；Evidence: 端口对齐可改变 a.z。
//       // Replacement: 下方全节点 snap 使用当前朝向；Risk: Low；Human Review: Required。
//       //       let side=dim(chosen,2);
//       //       if(side==0){
//       //         a.y=0;
//       //       }
//       //       if(side==1){
//       //         a.x=p[2]-w;
//       //       }
//       //       if(side==2){
//       //         a.y=p[3]-h;
//       //       }
//       //       if(side==3){
//       //         a.x=0;
//       //       }
//       pose[chosen]=a;
//       for(var child=0;child<n;child++){
//         if(dim(child,6)==chosen+1&&dim(child,40)==0){
//           let old=previousPose[child];
//           let dx=old.x-saved.x;
//           let dy=old.y-saved.y;
//           let turn=(a.z-saved.z+4)%4;
//           let pw=geometry[(chosen*4+saved.z)*80];
//           let ph=geometry[(chosen*4+saved.z)*80+1];
//           let cw=geometry[(child*4+old.z)*80];
//           let ch=geometry[(child*4+old.z)*80+1];
//           var point=vec2<i32>(dx,dy);
//           if(turn==1){
//             point=vec2<i32>(ph-dy-ch,dx);
//           }
//           if(turn==2){
//             point=vec2<i32>(pw-dx-cw,ph-dy-ch);
//           }
//           if(turn==3){
//             point=vec2<i32>(dy,pw-dx-cw);
//           }
//           pose[child]=vec3<i32>(a.xy+point,(old.z+turn)%4);
//         }
//       }
//       }
//     }
//     if(step>=0&&lane==0u&&dim(chosen,40)==0){
//       for(var node=0;node<n;node++){
//         if(dim(node,40)!=0){ continue; }
//         if(dim(node,72)>0&&dim(node,74)>0){
//           let required=dim(node,74)-1;
//           for(var turn=0;turn<4;turn++){ if(geometry[(node*4+turn)*80+2]==required){ pose[node].z=turn; break; } }
//         }
//         let side=dim(node,2);
//         if(side<0){
//           continue;
//         }
//         var a=pose[node];
//         let w=dim(node,0);
//         let h=dim(node,1);
//         a.x=clamp(a.x,0,max(0,p[2]-w));
//         a.y=clamp(a.y,0,max(0,p[3]-h));
//         if(side==0){
//           a.y=0;
//         }
//         if(side==1){
//           a.x=p[2]-w;
//         }
//         if(side==2){
//           a.y=p[3]-h;
//         }
//         if(side==3){
//           a.x=0;
//         }
//         pose[node]=a;
//       }
//     }
//     workgroupBarrier();
//     sums[lane]=score(lane);
//     if(configuration[8]!=0){
//       sums[lane]+=connections(lane,n,configuration[1],configuration[2],configuration[3]);
//     }
//     workgroupBarrier();
//     var stride=32u;
//     loop{
//       if(lane<stride){
//         sums[lane]+=sums[lane+stride];
//       }
//       workgroupBarrier();
//       if(stride==1u){
//         break;
//       }
//       stride/=2u;
//     }
//     if(lane==0u){
//       let cost=sums[0];
//       if(cost<best){
//         best=cost;
//         for(var i=0;i<n;i++){
//           bestPose[i]=pose[i];
//         }
//       }
//       let temperature=max(10.0,f32(p[6])*(1.0-f32(age%4096u)/4096.0));
//       if(cost<=current||f32(rnd())/4294967296.0<exp((current-cost)/temperature)){
//         current=cost;
//       }
//       else if(step>=0){
//         for(var i=0;i<n;i++){
//           pose[i]=previousPose[i];
//         }
//       }
//       if(step>=0){ age++; }
//     }
//     workgroupBarrier();
//   }
//   let offset=i32(id)*(n*6+3);
//   for(var i=i32(lane);i<n;i+=64){
//     let a=bestPose[i];
//     output[offset+1+i*3]=a.x;
//     output[offset+2+i*3]=a.y;
//     output[offset+3+i*3]=a.z;
//     output[offset+n*3+3+i*3]=pose[i].x;
//     output[offset+n*3+4+i*3]=pose[i].y;
//     output[offset+n*3+5+i*3]=pose[i].z;
//   }
//   if(lane==0u){
//     output[offset]=i32(best);
//     output[offset+n*3+1]=i32(randomState);
//     output[offset+n*3+2]=i32(age);
//   }
// }
//

// AI-REMOVED 2026-11-06:
// Reason: 撤回无收益的区域软代价及提案。
// Trigger: 三轮 Windows 20M 无完整布线。
// Evidence: round-1/2/3 远程实验报告。
// Replacement: partition-layout.ts 完整模块与真实路由评分。
// Risk: 分区轨迹改变，融合保持；Human Review: Required
// Original code:
//     if(dim(i,75)!=0){
//       cost+=f32(max(0,dim(i,76)-a.x)+max(0,dim(i,77)-a.y)+max(0,a.x+w-dim(i,78))+max(0,a.y+h-dim(i,79)))*120.0;
//     }
//       var regionMove=false;
//       if(dim(chosen,75)!=0){ regionMove=rnd()%100u<45u; }
//       if(regionMove){
//         let left=dim(chosen,76); let top=dim(chosen,77);
//         let right=max(left,dim(chosen,78)-w); let bottom=max(top,dim(chosen,79)-h);
//         if(rnd()%10u<3u){
//           a.x=left+i32(rnd()%u32(right-left+1)); a.y=top+i32(rnd()%u32(bottom-top+1));
//         } else {
//           a.x=clamp(a.x+i32(rnd()%7u)-3,left,right);
//           a.y=clamp(a.y+i32(rnd()%7u)-3,top,bottom);
//         }
//       } else {
