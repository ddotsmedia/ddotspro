# Staging on AWS (UAE, me-central-1)

What it creates: a private network across two zones, PostgreSQL 17 (encrypted, 14-day point-in-time recovery, deletion protection), Valkey for queues and rate limits, an OpenSearch domain, a private versioned media bucket, Secrets Manager for `DATABASE_URL` and `AUTH_SECRET`, ECS Fargate (ARM64) services for web, api and worker behind an HTTPS load balancer, and an AWS Backup plan (daily, kept 35 days) for the database and media.

## First deploy (needs the owner's AWS account)
1. Request an ACM certificate for the staging host in me-central-1.
2. `terraform init && terraform apply -var domain=staging.<your-domain> -var certificate_arn=<arn>`
3. Build and push images: `docker buildx build --platform linux/arm64 -f infra/Dockerfile --build-arg APP=api -t <ecr api url>:<tag> --push .` (repeat for web and worker), then `terraform apply -var image_tag=<tag> ...`.
4. Run migrations once per release: `aws ecs run-task` with the api task definition and the command override `pnpm db:migrate`.
5. Point the staging DNS name at the `load_balancer_dns` output.

## Restore drill (quarterly; target: staging back inside 2 hours)
1. `aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier relay-staging --target-db-instance-identifier relay-staging-drill --use-latest-restorable-time`
2. Point a copy of the api task at the drill database, call `/v1/health` and sample a few profiles and jobs.
3. Rebuild the search index from the database with the worker's `search-reindex-all` job.
4. Record the elapsed time, then delete the drill instance.
