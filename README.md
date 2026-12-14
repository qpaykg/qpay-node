# QPay · TypeScript SDK

Создайте тестовый счёт в сомах, покажите QR и сверьте квитанцию с заказом на своём сервере. **Node.js 22+, ESM, без зависимостей во время выполнения.** SDK не перемещает деньги, не вызывает банк, не подтверждает счёт за покупателя. Поддерживается только `mode: 'test'`, `currency: 'KGS'`.

## Первый счёт

1. Получите приглашение в [кабинет](https://qpay.kg/partner), откройте «Интеграция», выпустите тестовый ключ. Ключ показывается один раз. Для локальной платформы используйте её кабинет и её ключ.
2. Скачайте там архив `q-pay-sdk-1.1.0.tgz`. В новой приватной папке вне веб-каталога выполните:

```sh
npm init -y
npm install ./q-pay-sdk-1.1.0.tgz
# После публикации вместо архива: npm install @q-pay/sdk
```

3. Сохраните ключ в серверном окружении `QPAY_API_KEY`. Не коммитьте `.env`, не передавайте секрет в браузер. Для локальной платформы укажите и `QPAY_BASE_URL=http://127.0.0.1:4307`. В размещённой песочнице оставьте `QPAY_BASE_URL` незаданным. Не смешивайте ключи разных сред.
4. Запустите пример ниже или скопируйте [quickstart.ts](examples/quickstart.ts) из пакета в свой проект. Node не обрабатывает TypeScript внутри `node_modules`, поэтому для запуска примера используйте готовую JS-версию:

```sh
node --env-file=.env node_modules/@q-pay/sdk/dist/examples/quickstart.js ORD-1042
```

Откройте временный `qpay-guest.html`, перейдите по ссылке или считайте QR обычной камерой. На локальном стенде открывайте ссылку **на том же компьютере**: loopback на телефоне указывает на телефон. Ссылка с токеном даёт доступ к счёту и квитанции, не публикуйте её, не записывайте в логи. Подтвердите тест на странице и нажмите Enter в терминале. При прерывании удалите оставшийся HTML. Для новой покупки нужен новый ID, для повтора — прежний.

## Интеграция

```ts
import { QPay, type CreateCheckoutInput } from '@q-pay/sdk';

const qpay = new QPay({ environment: 'sandbox', timeout: 10_000 });
const input: CreateCheckoutInput = {
  orderId: 'ORD-1042', amount: '900.00', description: 'Бронь поля «Ротор»',
};
const order = await qpay.checkouts.create(input);
// Покажите order.checkoutUrl и, пока есть order.qrUrl, <img> на своей кассе.
// Позже, в обработчике проверки статуса, возьмите input из своей БД:
const current = await qpay.checkouts.reconcile(input);
if (current.status === 'confirmed') {
  // Сохраните current.receipt.id и current.receipt.confirmedAt один раз, в транзакции.
}
```

| Метод | Контракт |
| --- | --- |
| `checkouts.create(input, options?)` | PUT `/v1/orders/:orderId/checkout`. Тот же проект, ID и условия → тот же счёт. Изменение условий → конфликт. |
| `checkouts.get(orderId, options?)` | GET на том же пути, проверяет ID и структуру, но не знает ваших условий. |
| `checkouts.reconcile(input, options?)` | GET плюс проверка суммы и описания по сохранённому заказу. Не создаёт новый счёт. |

- ID — до 120 ASCII-символов: буква или цифра, затем буквы, цифры, `.`, `_`, `-`. Сумма — положительная десятичная строка, до 12 цифр до точки и двух после, без ведущих нулей. Ответ нормализован до двух знаков. Описание — 1–500 символов Unicode, не только пробелы, пробелы сохраняются.
- `pending` → `confirmed` или `expired`. Обычно срок — 30 минут; смотрите `expiresAt` в UTC и перечитывайте состояние с сервера. Только `confirmed` содержит `receipt`. Ссылка, QR и переход на сайт **не** являются подтверждением. При сверке сравните с сохранёнными `checkoutUrl`, `expiresAt` и предыдущей квитанцией. Не выполняйте повторную выдачу по одной квитанции.
- Любой метод принимает `{ signal: controller.signal, timeoutMs: 5_000 }`. По умолчанию 10 с с учётом чтения ответа. В конструкторе `timeout` и `timeoutMs` — альтернативы. Отмена прекращает ожидание, не отменяет заказ. Автоматических повторов нет.
- Для нового `QPay` API — `https://sandbox-api.qpay.kg`, счёт и SVG — `https://sandbox-pay.qpay.kg/c/…`. Разрешён также loopback для локальной разработки. Переадресации запрещены. На сервере можно передать `apiKey` и `baseUrl` явно вместо переменных окружения.
- Для старых интеграций `new QPayClient()` сохраняет `https://builder.qpay.kg`, `createCheckout` и `getCheckout`. На старом API `qrUrl` отсутствует. Новые адреса не переносят ключи или старые заказы. Для миграции создайте отдельный тестовый проект и используйте `QPay`.

## Ошибки и повторы

```ts
import { QPayError } from '@q-pay/sdk';
try {
  await qpay.checkouts.create(input);
} catch (err) {
  if (!(err instanceof QPayError)) throw err;
  console.error(err.code, err.status, err.requestId);
  // Приложение решает, когда запустить сверку; не меняйте orderId при таймауте.
}
```

`kind` — категория, `code` — стабильный код, `status` и `requestId` могут быть `null`.

| `code` | Действие |
| --- | --- |
| `INVALID_CONFIG`, `INVALID_AMOUNT`, `INVALID_DESCRIPTION`, `INVALID_ORDER_ID` | Проверьте параметры до отправки. |
| `UNAUTHORIZED`, `FORBIDDEN`, `BAD_REQUEST`, `ORDER_CONFLICT` | Проверьте ключ, проект и условия. Не заменяйте заказ. |
| `ORDER_NOT_FOUND` | Убедитесь в проекте и ID. После неопределённого PUT допустим ограниченный повтор того же PUT с теми же условиями. |
| `NETWORK_ERROR`, `REQUEST_TIMEOUT`, `REQUEST_ABORTED`, `SERVER_ERROR`, `RATE_LIMITED`, `HTTP_ERROR` | Результат может быть неизвестен. После паузы выполните `reconcile` с новым сигналом. Избегайте частого опроса. |
| `INVALID_RESPONSE`, `INVALID_WEBHOOK` | Не закрывайте заказ. Проверьте контракт, окружение и подпись, сверьтесь отдельным GET. |

## Локальные webhook

В публичной песочнице статус читается через GET. В локальном кабинете можно включить приёмник **до** подтверждения. [Пример обработчика](examples/receiver.ts) использует `verifyWebhook({secret, rawBody, timestamp, signature, idempotencyKey})`. Передавайте исходные байты до JSON-middleware, максимум 64 КиБ. Отдельный секрет, HMAC-SHA256 по `timestamp + '.' + rawBody`, окно ±300 секунд. Подпись не заменяет сверку заказа. Сохраняйте `event.id` с уникальным ограничением в транзакции с квитанцией. Повторная доставка должна вернуть 2xx без повторной выдачи.

## Разработка

`npm ci --ignore-scripts && npm test` собирает проект, генерирует `.d.ts` из исходников и проверяет контракт, отрицательные случаи и типы примеров. `npm pack` собирает установочный архив. [Порядок выпуска](RELEASING.md) · [изменения](CHANGELOG.md).
