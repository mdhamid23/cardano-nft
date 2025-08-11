type SwapDatum = {
    tokenA_policy: ByteArray
    tokenA_name: ByteArray
    amountA: Int

    tokenB_policy: ByteArray
    tokenB_name: ByteArray
    amountB: Int

    seller: Address
}

pub validator swap_validator {
  fn main(datum: SwapDatum, _redeemer: Unit, ctx: ScriptContext) -> Bool {
    let
      tx = ctx.tx

      paidToSeller = List.any(tx.outputs, fn (o: TxOutput) -> Bool {
        o.address == datum.seller &&
        Value.get(o.value, datum.tokenB_policy, datum.tokenB_name) >= datum.amountB
      })

      paidTokenA = List.any(tx.outputs, fn (o: TxOutput) -> Bool {
        Value.get(o.value, datum.tokenA_policy, datum.tokenA_name) >= datum.amountA
      })

      inputHasTokenA = List.any(tx.inputs, fn (i: TxInput) -> Bool {
        Value.get(i.output.value, datum.tokenA_policy, datum.tokenA_name) >= datum.amountA
      })
    in
      paidToSeller && paidTokenA && inputHasTokenA
  }
}
