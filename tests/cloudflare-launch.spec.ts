import {test,expect} from '@playwright/test';
import {createHmac} from 'node:crypto';
test('Cloudflare sign-in renders without runtime errors and private pages require a session',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await expect(page.getByRole('button',{name:'Sign in with Gmail'})).toBeVisible();
 await expect(page.getByText('A little more focus.')).toBeVisible();
 await page.goto('/mail');await expect(page).toHaveURL('http://127.0.0.1:3000/');expect(errors).toEqual([]);
});
test('the approved owner can open the fresh Gmail connection page',async({page,context})=>{
 const token='synthetic-browser-session',secret='synthetic-local-session-secret-at-least-32-characters';
 const value=encodeURIComponent(token+'.'+createHmac('sha256',secret).update(token).digest('base64'));
 await context.addCookies([{name:'better-auth.session_token',value,url:'http://127.0.0.1:3000',httpOnly:true,sameSite:'Lax'}]);
 await page.goto('/mail');await expect(page).toHaveURL(/\/connect$/);
 await expect(page.getByText('Signed in as owner@example.com')).toBeVisible();
 await expect(page.getByRole('button',{name:'Sign in with Gmail'})).toBeVisible();
});
test('forged browser sessions cannot open a mailbox or call RPC',async({page,context})=>{
 await context.addCookies([{name:'better-auth.session_token',value:'synthetic-browser-session.forged',url:'http://127.0.0.1:3000',httpOnly:true,sameSite:'Lax'}]);
 await page.goto('/mail');await expect(page).toHaveURL('http://127.0.0.1:3000/');
 const r=await page.request.post('/api/rpc',{headers:{origin:'http://127.0.0.1:3000','x-simplehuman-request':'1'},data:{method:'BOOT',args:{}}});expect(r.status()).toBe(401);
});
