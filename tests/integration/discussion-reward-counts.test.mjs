import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {AccountStore} from '../../lib/accounts.mjs';
import {DiscussionStore} from '../../lib/discussions.mjs';
import {NotificationStore} from '../../lib/notifications.mjs';

test('notification for a participated topic being adopted never counts as the comment being adopted', async t => {
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const accounts=new AccountStore(db);
  const password='Reward-counts!2026';
  const dev=(await accounts.register({name:'规则开发#9011',password,inviteCode:accounts.bootstrapInvite().code})).account;
  const ordinary=async name=>(await accounts.register({name,password,inviteCode:accounts.createInvite(dev.id).code})).account;
  const owner=await ordinary('议题发起#9012'),writer=await ordinary('只留意见#9013');
  const actor=(account,extra={})=>({name:account.name,token:'session-'+account.id,role:'player',...extra});
  const notifications=new NotificationStore(db);
  const discussions=new DiscussionStore(db,{onAdopt:events=>accounts.recordDiscussionRewards(events),onNotify:event=>notifications.create(event)});
  const topic=discussions.create(actor(owner),{kind:'mechanism',title:'奖励分开',animalName:'仅议题采纳不代表留言被采纳',body:'用于核对参与留言通知与主动采纳留言的区别。'});
  const comment=discussions.addComment(topic.id,actor(writer),{body:'留下有价值的意见，但作者尚未主动采纳。'}).comments[0];
  discussions.adopt(topic.id,actor(dev,{canAdoptTopics:true}),{revision:topic.revision});
  for(let index=0;index<2;index++){
    discussions.reconcileQuotaRewards();
    const profile=new AccountStore(db).profile(writer.id);
    assert.equal(profile.collaborationStats.commentAdoptionCount,0);
    assert.equal(profile.discussionRewardQuota,0);
    assert.equal(discussions.get(topic.id,actor(writer)).comments[0].acceptedAt,null);
  }
  const messages=notifications.list(writer.id).items;
  assert.ok(messages.some(item=>item.title==='您参与留言的议题已被采纳'));
  assert.ok(!messages.some(item=>item.title==='留言已被采纳'));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM account_invite_rewards WHERE kind='comment_author' AND account_id=?").get(writer.id).n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM discussion_adoption_reward_snapshots WHERE kind='comment' AND source_id=?").get(comment.id).n,0);
  assert.equal(accounts.profile(owner.id).discussionRewardQuota,1);
});
