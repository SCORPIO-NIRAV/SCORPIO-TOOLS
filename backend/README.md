# SCORPIO TOOLS Billing API (Cloudflare Workers + D1 + Razorpay)

This is a starter backend. It is NOT live until deployed and configured.

## Pricing
- Monthly: INR 99/month
- Yearly: INR 799/year

## What it does
- GET /api/health — health check
- GET /api/plans — public plan labels
- POST /api/subscribe — creates a Razorpay subscription and returns its short checkout URL
- POST /api/webhook — verifies Razorpay webhook HMAC and stores subscription status
- GET /api/access?email=... — basic entitlement lookup

## Important production requirements
1. Create two Razorpay Subscription Plans in the Razorpay Dashboard: INR 99 monthly and INR 799 yearly. Copy their plan IDs.
2. Configure Cloudflare Worker secrets (never commit secrets):
   - RAZORPAY_KEY_ID
   - RAZORPAY_KEY_SECRET
   - RAZORPAY_WEBHOOK_SECRET
   - MONTHLY_PLAN_ID
   - YEARLY_PLAN_ID
3. Create a Cloudflare D1 database named scorpio-tools-billing and run schema.sql.
4. Replace database_id in wrangler.toml with the D1 database ID.
5. Deploy the Worker and set ALLOWED_ORIGIN to the exact published website origin.
6. In Razorpay Dashboard, add webhook URL: https://YOUR-WORKER-DOMAIN/api/webhook and use the same webhook secret in Cloudflare. Subscribe to relevant subscription events (at minimum subscription.activated, subscription.charged, subscription.cancelled, subscription.halted, subscription.completed).
7. Test end-to-end with Razorpay Test Mode before switching to Live Mode.

## Security / limitations before launch
- Do not put Razorpay Key Secret or webhook secret in browser code or GitHub.
- Do not activate Pro based on the browser redirect or checkout URL alone. Use verified server-side webhook events.
- This starter stores email + subscription status; it is not a complete user-account system. Before public launch, add email ownership verification/login, idempotent webhook event storage, cancellation/customer portal, expiry/grace-period handling, rate limiting, and stronger access tokens.
- Access lookup by email is only a scaffold and must NOT be used as final authorization because an unverified email could be entered by someone else.
- Configure the Razorpay webhook secret separately from the API Key Secret.
- Razorpay Subscriptions require customer authorization/mandate and supported payment method; the customer completes the authorization checkout.
