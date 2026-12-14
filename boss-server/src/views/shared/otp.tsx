/** 六位一次性验证码输入：拆分为 6 个单字符输入框，自动聚焦、回退与粘贴合并 */
export function OtpInput(props: { name: string; id?: string }) {
  return (
    <div class="flex gap-2" data-otp-input>
      {Array.from({ length: 6 }, (_, i) => (
        <input
          key={i}
          id={i === 0 ? props.id : undefined}
          type="text"
          inputmode="numeric"
          autocomplete={i === 0 ? "one-time-code" : "off"}
          maxlength={1}
          pattern="[0-9]"
          class="input size-12 text-center text-lg font-semibold"
          data-otp-index={i}
          aria-label={`验证码第 ${i + 1} 位`}
        />
      ))}
      <input type="hidden" name={props.name} />
    </div>
  );
}
