# 🚀 AI-BOS BFF Production Deployment Guide

## 📋 **PRE-DEPLOYMENT CHECKLIST**

### ✅ **Environment Setup**

- [ ] **Environment file configured** - Copy `env.production.example` to `.env.production`
- [ ] **ERP credentials set** - `ERP_BASE_URL`, `ERP_API_KEY`, `ERP_API_SECRET`
- [ ] **Redis configured** - `REDIS_URL` for distributed storage
- [ ] **Security settings** - `ALLOWED_RESOURCES`, `ALLOWED_METHODS`, `CORS_ORIGINS`
- [ ] **Monitoring enabled** - `METRICS_ENABLED=true`, `LOG_LEVEL=info`

### ✅ **Infrastructure Requirements**

- [ ] **Node.js 20+** - Runtime environment
- [ ] **Redis 7+** - Distributed storage and caching
- [ ] **Docker** - Container runtime (optional but recommended)
- [ ] **Load balancer** - Nginx, Traefik, or cloud LB
- [ ] **SSL certificates** - HTTPS termination
- [ ] **Monitoring stack** - Prometheus + Grafana

### ✅ **Security Requirements**

- [ ] **Firewall configured** - Only necessary ports open
- [ ] **SSL/TLS enabled** - HTTPS only in production
- [ ] **API keys secured** - Environment variables, not hardcoded
- [ ] **CORS configured** - Restrict origins to known domains
- [ ] **Rate limiting active** - Prevent abuse and DoS

## 🐳 **DOCKER DEPLOYMENT**

### **Option 1: Docker Compose (Recommended)**

#### **1. Clone and Configure**

```bash
git clone <your-repo>
cd AI-BOS-BFF
cp env.production.example .env.production
# Edit .env.production with your settings
```

#### **2. Start Production Stack**

```bash
# Start all services
docker-compose -f docker-compose.production.yml up -d

# Check service health
docker-compose -f docker-compose.production.yml ps

# View logs
docker-compose -f docker-compose.production.yml logs -f bff
```

#### **3. Verify Deployment**

```bash
# Health check
curl http://localhost:3000/api/health

# Deep health check
curl http://localhost:3000/api/health?deep=true

# Metrics endpoint
curl http://localhost:3000/api/metrics

# Test ERP integration
curl -X GET "http://localhost:3000/api/erp/resource/Customer?limit=5"
```

### **Option 2: Standalone Docker**

#### **1. Build Image**

```bash
docker build -f packages/bff-standalone/Dockerfile -t aibos-bff:latest .
```

#### **2. Run Container**

```bash
docker run -d \
  --name aibos-bff \
  --restart unless-stopped \
  -p 3000:3000 \
  --env-file .env.production \
  -v ./logs:/srv/logs \
  aibos-bff:latest
```

## ☁️ **CLOUD DEPLOYMENT**

### **AWS ECS/Fargate**

#### **Task Definition**

```json
{
  "family": "aibos-bff",
  "networkMode": "awsvpc",
  "requiresCompatibilities": ["FARGATE"],
  "cpu": "512",
  "memory": "1024",
  "executionRoleArn": "arn:aws:iam::account:role/ecsTaskExecutionRole",
  "containerDefinitions": [
    {
      "name": "bff",
      "image": "your-registry/aibos-bff:latest",
      "portMappings": [{ "containerPort": 3000, "protocol": "tcp" }],
      "environment": [
        { "name": "NODE_ENV", "value": "production" },
        {
          "name": "REDIS_URL",
          "value": "redis://your-elasticache-endpoint:6379"
        }
      ],
      "secrets": [
        {
          "name": "ERP_API_KEY",
          "valueFrom": "arn:aws:ssm:region:account:parameter/bff/erp-api-key"
        },
        {
          "name": "ERP_API_SECRET",
          "valueFrom": "arn:aws:ssm:region:account:parameter/bff/erp-api-secret"
        }
      ],
      "healthCheck": {
        "command": [
          "CMD-SHELL",
          "node -e \"require('http').get('http://localhost:3000/api/health', (res) => process.exit(res.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))\""
        ],
        "interval": 30,
        "timeout": 5,
        "retries": 3,
        "startPeriod": 60
      },
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": {
          "awslogs-group": "/ecs/aibos-bff",
          "awslogs-region": "us-east-1",
          "awslogs-stream-prefix": "ecs"
        }
      }
    }
  ]
}
```

#### **Service Definition**

```json
{
  "serviceName": "aibos-bff",
  "cluster": "production",
  "taskDefinition": "aibos-bff:1",
  "desiredCount": 2,
  "launchType": "FARGATE",
  "networkConfiguration": {
    "awsvpcConfiguration": {
      "subnets": ["subnet-12345", "subnet-67890"],
      "securityGroups": ["sg-bff-production"],
      "assignPublicIp": "DISABLED"
    }
  },
  "loadBalancers": [
    {
      "targetGroupArn": "arn:aws:elasticloadbalancing:region:account:targetgroup/bff-tg/1234567890",
      "containerName": "bff",
      "containerPort": 3000
    }
  ]
}
```

### **Kubernetes Deployment**

#### **Deployment Manifest**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: aibos-bff
  namespace: production
spec:
  replicas: 3
  selector:
    matchLabels:
      app: aibos-bff
  template:
    metadata:
      labels:
        app: aibos-bff
    spec:
      containers:
        - name: bff
          image: your-registry/aibos-bff:latest
          ports:
            - containerPort: 3000
          env:
            - name: NODE_ENV
              value: "production"
            - name: REDIS_URL
              value: "redis://redis-service:6379/0"
          envFrom:
            - secretRef:
                name: bff-secrets
          resources:
            requests:
              memory: "256Mi"
              cpu: "250m"
            limits:
              memory: "512Mi"
              cpu: "500m"
          livenessProbe:
            httpGet:
              path: /api/health
              port: 3000
            initialDelaySeconds: 30
            periodSeconds: 30
            timeoutSeconds: 5
            failureThreshold: 3
          readinessProbe:
            httpGet:
              path: /api/health?deep=true
              port: 3000
            initialDelaySeconds: 10
            periodSeconds: 10
            timeoutSeconds: 3
            failureThreshold: 2
---
apiVersion: v1
kind: Service
metadata:
  name: aibos-bff-service
  namespace: production
spec:
  selector:
    app: aibos-bff
  ports:
    - protocol: TCP
      port: 80
      targetPort: 3000
  type: ClusterIP
```

## 🔧 **CONFIGURATION MANAGEMENT**

### **Environment Variables Priority**

1. **Docker environment** (highest priority)
2. **`.env.production` file**
3. **System environment variables**
4. **Default values** (lowest priority)

### **Required Configuration**

```bash
# Minimum required for production
ERP_BASE_URL=https://your-erp-system.com
ERP_API_KEY=your-api-key
ERP_API_SECRET=your-api-secret

# Recommended for production
REDIS_URL=redis://your-redis:6379/0
CORS_ORIGINS=https://your-frontend.com
METRICS_ENABLED=true
LOG_LEVEL=info
```

### **Security Configuration**

```bash
# Resource access control
ALLOWED_RESOURCES=Customer,Item,Address,Contact,Sales Order
ALLOWED_METHODS=frappe.client.get_value,frappe.client.get_list

# Rate limiting
RATE_LIMIT_MAX_REQUESTS=100
RATE_LIMIT_WINDOW_MS=60000

# Security limits
MAX_PAYLOAD_SIZE=10485760
MAX_UPLOAD_SIZE=52428800
```

## 📊 **MONITORING SETUP**

### **Metrics Collection**

```bash
# Prometheus scrape config
curl http://localhost:3000/api/metrics

# Key metrics to monitor:
# - http_requests_total
# - http_request_duration_seconds
# - bff_rate_limit_drops_total
# - bff_circuit_breaker_state
# - bff_event_loop_lag_seconds
```

### **Health Check Endpoints**

```bash
# Shallow health (fast)
GET /api/health
Response: {"status": "healthy", "timestamp": "...", "uptime": 123}

# Deep health (comprehensive)
GET /api/health?deep=true
Response: {
  "status": "healthy",
  "checks": {
    "memory": {"status": "healthy", "details": {...}},
    "erp": {"status": "healthy", "details": {...}},
    "redis": {"status": "healthy", "details": {...}}
  }
}
```

### **Log Management**

```bash
# Structured JSON logs
{"level": "info", "msg": "Request processed", "requestId": "req-123", "duration": 150}

# Log aggregation (ELK Stack example)
# - Elasticsearch: Store logs
# - Logstash: Process logs
# - Kibana: Visualize logs
```

## 🚨 **PRODUCTION OPERATIONS**

### **Deployment Process**

1. **Build and test** - `pnpm build && pnpm test:ci`
2. **Security scan** - Container and dependency scanning
3. **Staging deployment** - Test in staging environment
4. **Blue-green deployment** - Zero-downtime production update
5. **Health verification** - Confirm all health checks pass
6. **Monitoring validation** - Verify metrics and alerts

### **Scaling Guidelines**

```bash
# Horizontal scaling (recommended)
# - Multiple container instances
# - Load balancer distribution
# - Shared Redis for state

# Vertical scaling limits
# - CPU: 500m-1000m per instance
# - Memory: 512Mi-1Gi per instance
# - Connections: ~1000 per instance
```

### **Backup Strategy**

```bash
# Redis backup (if using persistence)
redis-cli --rdb /backup/bff-cache-$(date +%Y%m%d).rdb

# Configuration backup
cp .env.production /backup/env-$(date +%Y%m%d).backup
```

## 🔍 **TROUBLESHOOTING**

### **Common Issues**

#### **ERP Connection Issues**

```bash
# Check ERP connectivity
curl -H "Authorization: token $ERP_API_KEY" $ERP_BASE_URL/api/method/ping

# Check BFF ERP health
curl http://localhost:3000/api/health?deep=true
```

#### **Redis Issues**

```bash
# Check Redis connectivity
redis-cli -u $REDIS_URL ping

# Check BFF Redis health
curl http://localhost:3000/api/health?deep=true
```

#### **Performance Issues**

```bash
# Check metrics
curl http://localhost:3000/api/metrics | grep -E "(request_duration|memory|event_loop)"

# Check logs
docker logs aibos-bff --tail 100
```

### **Emergency Procedures**

#### **Circuit Breaker Activation**

```bash
# Check circuit breaker state
curl http://localhost:3000/api/metrics | grep circuit_breaker_state

# Manual circuit breaker reset (if needed)
# Restart service to reset circuit breaker state
```

#### **Rate Limit Issues**

```bash
# Check rate limit metrics
curl http://localhost:3000/api/metrics | grep rate_limit_drops

# Adjust rate limits if needed
# Update RATE_LIMIT_MAX_REQUESTS environment variable
```

## 🎯 **SUCCESS CRITERIA**

### **Performance Targets**

- **Response time**: P95 < 300ms, P99 < 800ms
- **Availability**: 99.95% uptime
- **Error rate**: < 0.05% for all requests
- **Throughput**: Handle 100+ RPS per instance

### **Operational Targets**

- **Health checks**: All green within 30 seconds of startup
- **Metrics collection**: 100% operational
- **Log aggregation**: All logs captured and searchable
- **Alerting**: Critical issues detected within 60 seconds

### **Security Targets**

- **Zero critical vulnerabilities** in dependencies
- **All requests authenticated** and authorized
- **Rate limiting active** and effective
- **Input validation** blocking malicious requests

Your AI-BOS BFF is now **production-ready** with enterprise-grade configuration, monitoring, and deployment capabilities! 🎊
