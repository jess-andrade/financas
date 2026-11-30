do $$
declare c uuid; p uuid; person record; tax_box uuid; bonus_box uuid; expense_category uuid;
begin
  insert into financas.companies(name) values('Minha empresa') returning id into c;
  insert into financas.categories(company_id,name,direction) values(c,'Despesas empresariais','out') returning id into expense_category;
  insert into financas.categories(company_id,name,direction) values (c,'Serviços','in'),(c,'Remunerações','out'),(c,'Impostos','out'),(c,'Administrativo','out');
  insert into financas.reserves(company_id,name,purpose,icon,color) values(c,'Impostos','Provisão tributária gerencial','tax','#597aa5') returning id into tax_box;
  insert into financas.reserves(company_id,name,purpose,monthly,icon,color) values(c,'Despesas empresariais','Obrigações anuais da empresa',500,'briefcase','#31816b');
  for person in select * from (values('Giovanni',56.55,'#956b44'),('Luiz',63.00,'#81648c')) v(name,hourly,color) loop
    insert into financas.professionals(company_id,name) values(c,person.name) returning id into p;
    insert into financas.rates values(c,p,'-infinity',person.hourly,9,7);
    insert into financas.reserves(company_id,name,monthly,icon,color) values(c,'Décimo terceiro '||person.name,500,'gift',person.color) returning id into bonus_box;
    insert into financas.deduction_rules(company_id,professional_id,name,kind,amount,valid_from,reserve_id) values
      (c,p,'INSS','fixed',170,'-infinity',null),(c,p,'Ajuda de custo','fixed',250,'-infinity',null),
      (c,p,'Impostos','tax',0,'-infinity',tax_box),(c,p,'Décimo terceiro','fixed',500,'-infinity',bonus_box);
  end loop;
  insert into financas.recurring(company_id,title,direction,amount,category_id,every_months)
    select c,title,'out',amount,expense_category,12
    from (values('Alvará',175.56),('PGR',400.00),('PCSMO',400.00),('ASO Giovanni',60.00),
      ('ASO Luiz',52.00),('Contabilidade — referência anual',3600.00)) v(title,amount);
end $$;
